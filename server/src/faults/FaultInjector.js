// Fault testing: break things on purpose, for a set time, to see the system recover.
//
//   disconnect  drop the rosbridge connection (link loss). Missions pause and
//               resume; the server sends "stop" on reconnect.
//   odom-loss   the robot stops reporting its position (sensor/link loss).
//               Missions pause and resume; if it lasts > 15 s the robot is lost.
//   stall       drive commands are replaced with "stop" (stuck wheels or a
//               blocked path). Navigation sees no progress, the attempt fails,
//               and the mission is retried.
//
// These act on the server side of the link, so they work the same with the
// real sim and the mock.
import { FAULTS } from "../config/index.js";
import { iso } from "../utils/format.js";

export const FAULT_TYPES = ["disconnect", "odom-loss", "stall"];

export class FaultError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export class FaultInjector {
  constructor({ bridge, robots }) {
    this.bridge = bridge;
    this.robots = new Map(robots.map((r) => [r.id, r]));
  }

  inject({ type, robotId, durationMs }) {
    if (!FAULT_TYPES.includes(type)) throw new FaultError(`type must be one of: ${FAULT_TYPES.join(", ")}`);
    if (!Number.isInteger(durationMs) || durationMs < FAULTS.minDurationMs || durationMs > FAULTS.maxDurationMs)
      throw new FaultError(`durationMs must be an integer in [${FAULTS.minDurationMs}, ${FAULTS.maxDurationMs}]`);

    const until = Date.now() + durationMs;
    if (type === "disconnect") {
      this.bridge.simulateOutage(durationMs);
      return { type, until: iso(until) };
    }

    const robot = this.robots.get(robotId);
    if (!robot) throw new FaultError(`Unknown robot "${robotId}"`, 404);
    if (type === "stall") robot.stall(durationMs);
    if (type === "odom-loss") robot.loseOdom(durationMs);
    return { type, robotId, until: iso(until) };
  }

  active() {
    const out = [];
    if (this.bridge.inOutage) out.push({ type: "disconnect", until: iso(this.bridge.outageUntil) });
    for (const robot of this.robots.values()) {
      for (const f of robot.activeFaults()) out.push({ ...f, robotId: robot.id });
    }
    return out;
  }

  clear() {
    for (const robot of this.robots.values()) robot.clearFaults();
    this.bridge.endOutage();
  }
}
