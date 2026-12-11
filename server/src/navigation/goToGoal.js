// Go-to-goal navigation: drives a robot to a mission's (x, y) goal.
//
// It plugs into MissionManager as its executor:
//   new MissionManager({ robots, executor: createGoToGoalExecutor() })
//
// CONTROL LOOP (10 Hz)
//   1. Read the robot's pose from /odom.
//   2. distance = how far to the goal; headingError = angle between where the
//      robot faces and where the goal is (-pi..pi).
//   3. If headingError is large (> ~35°): turn on the spot.
//      Otherwise: drive forward, slowing as it nears the goal and as the
//      heading error grows, while steering to cancel the error.
//   4. Within goalTolerance (5 cm): stop -> mission succeeded.
//
// AVOIDING OTHER ROBOTS (simple local rules, not a path planner)
// Only robots within AVOIDANCE.radius (0.6 m) and in front of us count.
//   1. Right of way: if one of them is on a mission and outranks us (lower id:
//      tb3_0 > tb3_1 > tb3_2), stop and wait for it to pass. Phase: "giving way to tb3_0".
//   2. Going around: if one is between us and the goal (a robot that is waiting
//      for us, or a parked one), drive around it, keeping it on our left, i.e.
//      passing on its right. Phase: "going around tb3_2".
//   3. Otherwise head for the goal.
// One robot always waits and the other always moves, so two robots can't
// freeze facing each other. Time spent waiting or going around doesn't count
// against the timeout or the no-progress check.
//
// FAILURES (the attempt fails with a reason; MissionManager may retry it)
//   - timed out:     took far longer than the straight-line drive should
//   - no progress:   didn't get 2 cm closer for 5 s (stuck, or circling)
//   - lost contact:  robot unreachable for waitForRobotMs (15 s). Not retried:
//                    the robot is lost, so MissionManager holds its queue instead.
//
// PAUSING
// If the robot drops out (bridge down, or its position is more than
// maxPoseAgeMs old), the loop pauses instead of failing: it reports the phase
// "waiting for robot", freezes its timeout and no-progress clocks, and carries
// on when the robot is back. Steering on an old position would mean driving blind.
//
// Cancelling the mission (or an emergency stop) aborts the loop, and the
// robot is always stopped when the loop exits, whatever the reason.
import { NAVIGATION, AVOIDANCE } from "../config/index.js";

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, max) => Math.max(-max, Math.min(max, v));

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });

/**
 * One control step. Pure, for testing.
 *   pose, goal: { x, y, yaw } and { x, y } on the map
 *   others:     [{ id, x, y, rightOfWay }] other robots. rightOfWay = it's on a
 *               mission and outranks us, so we wait for it.
 * Returns { linear, angular, distance, headingError, avoiding }, where avoiding
 * is null or { id, mode: "waiting" | "around" }.
 */
export function computeCommand(pose, goal, cfg = NAVIGATION, others = [], avoid = AVOIDANCE) {
  const dx = goal.x - pose.x;
  const dy = goal.y - pose.y;
  const distance = Math.hypot(dx, dy);
  const goalDir = Math.atan2(dy, dx);
  const headingError = wrap(goalDir - pose.yaw);

  // Other robots near us and in front (behind us isn't our problem)
  const near = others
    .map((o) => {
      const d = Math.hypot(o.x - pose.x, o.y - pose.y);
      const dir = Math.atan2(o.y - pose.y, o.x - pose.x);
      return { ...o, d, dir, bearing: wrap(dir - pose.yaw) };
    })
    .filter((o) => o.d <= avoid.radius && Math.abs(o.bearing) <= avoid.fieldOfView)
    .sort((a, b) => a.d - b.d);

  // 1. Right of way: a higher-ranked robot on a mission is close in front: wait.
  const yieldTo = near.find((o) => o.rightOfWay);
  if (yieldTo) {
    return { linear: 0, angular: 0, distance, headingError, avoiding: { id: yieldTo.id, mode: "waiting" } };
  }

  // 2. Something on our straight line to the goal: go around it, keeping it on our left.
  const blocker = near.find((o) => {
    const off = wrap(o.dir - goalDir);
    const along = o.d * Math.cos(off);           // how far down the path it is
    const lateral = Math.abs(o.d * Math.sin(off)); // how far to the side of the path
    // Up to the goal and just past it: a robot parked on the goal is in the way too
    return along > 0 && along < distance + avoid.clearance && lateral < avoid.clearance;
  });
  if (blocker) {
    // Tangent to a circle around it, passing on its right; veer outward if too close
    const outward = blocker.d < avoid.stopRadius ? 0.5 : 0;
    const desired = blocker.dir - Math.PI / 2 - outward;
    const err = wrap(desired - pose.yaw);
    const angular = clamp(cfg.kAngular * err, cfg.maxAngular);
    const linear = Math.abs(err) > cfg.rotateInPlaceAbove ? 0 : cfg.maxLinear * 0.6 * Math.cos(err);
    return { linear, angular, distance, headingError, avoiding: { id: blocker.id, mode: "around" } };
  }

  // 3. Clear: head for the goal
  const angular = clamp(cfg.kAngular * headingError, cfg.maxAngular);
  const linear =
    Math.abs(headingError) > cfg.rotateInPlaceAbove
      ? 0
      : Math.min(cfg.maxLinear, cfg.kLinear * distance) * Math.cos(headingError);
  return { linear, angular, distance, headingError, avoiding: null };
}

/** Lower id = higher rank: tb3_0 has right of way over tb3_1, and so on. */
const outranks = (a, b) => a.localeCompare(b, undefined, { numeric: true }) < 0;

export function createGoToGoalExecutor(options = {}) {
  const cfg = { ...NAVIGATION, ...options };
  const tickMs = 1000 / cfg.rateHz;

  return async function goToGoal(mission, { robot, others = [], signal, setPhase: reportPhase = () => {} }) {
    // Report the phase only when it changes
    let phase = null;
    const setPhase = (p) => {
      if (p === phase) return;
      phase = p;
      reportPhase(p);
    };
    const goal = mission.goal;
    const startedAt = Date.now();
    let deadline = null;
    let best = Infinity;
    let bestAt = startedAt;
    let unhealthySince = null;
    let lastTick = null;
    let avoidedMs = 0;

    robot.missionId = mission.id;
    try {
      while (!signal.aborted) {
        const now = Date.now();

        // Can we trust the pose? If not, pause until the robot is back.
        const poseFresh = robot.lastOdomAt == null || now - robot.lastOdomAt <= cfg.maxPoseAgeMs;
        if (!robot.healthy || !robot.pose || !poseFresh) {
          if (unhealthySince === null) {
            unhealthySince = now;
            setPhase("waiting for robot");
          }
          if (now - unhealthySince > cfg.waitForRobotMs) {
            const err = new Error(`lost contact with robot for ${Math.round(cfg.waitForRobotMs / 1000)} s`);
            err.retryable = false;
            throw err;
          }
          robot.setVelocity(0, 0); // harmless if the bridge is down
          await sleep(tickMs, signal);
          continue;
        }
        if (unhealthySince !== null) {
          // Back: don't count the outage against the timeout or progress clocks
          const paused = now - unhealthySince;
          if (deadline !== null) deadline += paused;
          bestAt = now;
          unhealthySince = null;
          setPhase(null);
        }

        const nearby = others
          .filter((o) => o.pose)
          .map((o) => ({ id: o.id, x: o.pose.x, y: o.pose.y, rightOfWay: Boolean(o.missionId) && outranks(o.id, robot.id) }));
        const cmd = computeCommand(robot.pose, goal, cfg, nearby, cfg.avoidance ?? AVOIDANCE);
        const av = cmd.avoiding;
        setPhase(av ? (av.mode === "waiting" ? `giving way to ${av.id}` : `going around ${av.id}`) : null);

        if (cmd.distance <= cfg.goalTolerance) return; // arrived

        // Set the timeout from the first good reading
        deadline ??= now + (cmd.distance / cfg.maxLinear) * 1000 * cfg.timeoutFactor + cfg.timeoutPaddingMs;

        // Giving way or going around: don't count it as slow or stuck,
        // but don't let it go on forever (e.g. a parked robot sitting on our goal)
        if (av) {
          const dt = now - (lastTick ?? now);
          deadline += dt;
          avoidedMs += dt;
          best = cmd.distance;
          bestAt = now;
          const limit = (cfg.avoidance ?? AVOIDANCE).maxAvoidMs;
          if (avoidedMs > limit) throw new Error(`blocked by ${av.id} for ${Math.round(limit / 1000)} s`);
        }
        lastTick = now;

        if (now > deadline) throw new Error(`timed out ${cmd.distance.toFixed(2)} m from the goal`);

        if (cmd.distance < best - cfg.stuckMinProgress) {
          best = cmd.distance;
          bestAt = now;
        } else if (now - bestAt > cfg.stuckWindowMs) {
          throw new Error(`no progress for ${cfg.stuckWindowMs / 1000} s, ${cmd.distance.toFixed(2)} m from the goal`);
        }

        robot.setVelocity(cmd.linear, cmd.angular);
        await sleep(tickMs, signal);
      }
    } finally {
      robot.stop();
      robot.missionId = null;
    }
  };
}
