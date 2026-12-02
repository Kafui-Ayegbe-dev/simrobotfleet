// Unit tests for Milestone 5 recovery: retries, queue hold, pausing
// navigation, and the robot's safety stops. No ROS, no HTTP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { MissionManager } from "../src/missions/MissionManager.js";
import { createGoToGoalExecutor } from "../src/navigation/goToGoal.js";
import { Robot } from "../src/robots/Robot.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(10); }
  throw new Error("timed out waiting");
};
const fakeRobot = (extra = {}) => Object.assign(new EventEmitter(), { id: "r1", ...extra });

// ---------- Retries ----------

test("a failed attempt is retried, then succeeds", async () => {
  let calls = 0;
  const executor = async () => { if (++calls < 2) throw new Error("no progress"); };
  const m = new MissionManager({ robots: [fakeRobot()], executor, retryDelayMs: 20 });
  const states = [];
  m.on("update", (x) => states.push(x.state));

  const mission = m.create({ robotId: "r1", goal: { x: 1, y: 0 } });
  await until(() => mission.state === "succeeded");
  assert.equal(mission.attempt, 2);
  assert.deepEqual(states.filter((s, i) => s !== states[i - 1]), ["queued", "active", "retrying", "active", "succeeded"]);
  const retry = mission.history.find((h) => h.state === "retrying");
  assert.equal(retry.error, "no progress", "each failed attempt keeps its reason");
});

test("gives up after maxAttempts and keeps the last reason", async () => {
  let calls = 0;
  const executor = async () => { throw new Error(`fail ${++calls}`); };
  const m = new MissionManager({ robots: [fakeRobot()], executor, retryDelayMs: 5, maxAttempts: 3 });
  const mission = m.create({ robotId: "r1", goal: { x: 1, y: 0 } });
  await until(() => mission.state === "failed");
  assert.equal(calls, 3);
  assert.equal(mission.error, "fail 3");
  assert.equal(mission.history.filter((h) => h.state === "retrying").length, 2);
});

test("errors marked retryable=false fail straight away", async () => {
  let calls = 0;
  const executor = async () => { calls++; const e = new Error("robot lost"); e.retryable = false; throw e; };
  const m = new MissionManager({ robots: [fakeRobot()], executor, retryDelayMs: 5 });
  const mission = m.create({ robotId: "r1", goal: { x: 1, y: 0 } });
  await until(() => mission.state === "failed");
  assert.equal(calls, 1);
});

test("retry delay doubles, and cancelling during it cancels the mission", async () => {
  const startedAt = [];
  const executor = async () => { startedAt.push(Date.now()); throw new Error("x"); };
  const m = new MissionManager({ robots: [fakeRobot()], executor, retryDelayMs: 60, maxAttempts: 3 });
  const mission = m.create({ robotId: "r1", goal: { x: 1, y: 0 } });
  await until(() => startedAt.length === 3 || mission.state === "failed");
  const gaps = [startedAt[1] - startedAt[0], startedAt[2] - startedAt[1]];
  assert.ok(gaps[0] >= 55 && gaps[1] >= 110, `expected ~60 ms then ~120 ms, got ${gaps}`);

  const m2 = new MissionManager({ robots: [fakeRobot()], executor: async () => { throw new Error("x"); }, retryDelayMs: 5000 });
  const b = m2.create({ robotId: "r1", goal: { x: 1, y: 0 } });
  await until(() => b.state === "retrying");
  m2.cancel(b.id);
  await until(() => b.state === "cancelled", 500);
});

test("executor progress notes show up as the mission's phase", async () => {
  let release;
  const executor = (_m, { setPhase }) => new Promise((r) => { setPhase("waiting for robot"); release = () => { setPhase(null); r(); }; });
  const m = new MissionManager({ robots: [fakeRobot()], executor });
  const mission = m.create({ robotId: "r1", goal: { x: 1, y: 0 } });
  await until(() => mission.phase === "waiting for robot");
  release();
  await until(() => mission.state === "succeeded");
  assert.equal(mission.phase, null);
});

// ---------- Holding the queue ----------

test("missions wait on hold while the robot is offline, then start by themselves", async () => {
  const robot = fakeRobot({ healthy: false });
  const m = new MissionManager({ robots: [robot], holdCheckMs: 20 });
  const mission = m.create({ robotId: "r1", goal: { x: 1, y: 0 } });

  await sleep(80);
  assert.equal(mission.state, "queued");
  assert.equal(m.isHeld("r1"), true);

  robot.healthy = true;
  await until(() => mission.state === "active");
  assert.equal(m.isHeld("r1"), false);
  m.dispose();
});

// ---------- Navigation pauses instead of failing ----------

function simRobot() {
  const r = {
    id: "sim", pose: { x: 0, y: 0, yaw: 0 }, healthy: true, missionId: null, cmd: { linear: 0, angular: 0 },
    setVelocity(l, a) { r.cmd = { linear: l, angular: a }; return true; },
    stop() { r.cmd = { linear: 0, angular: 0 }; return true; },
  };
  r.timer = setInterval(() => {
    if (!r.healthy) return; // frozen while "offline"
    r.pose.yaw += r.cmd.angular * 0.02;
    r.pose.x += r.cmd.linear * Math.cos(r.pose.yaw) * 0.02;
    r.pose.y += r.cmd.linear * Math.sin(r.pose.yaw) * 0.02;
  }, 20);
  return r;
}
const fastNav = { maxLinear: 0.5, maxAngular: 4, kLinear: 2, rateHz: 50 };

test("navigation pauses while the robot is unreachable and resumes after", async () => {
  const robot = simRobot();
  const phases = [];
  try {
    // A short no-progress window: the pause must NOT count against it
    const run = createGoToGoalExecutor({ ...fastNav, stuckWindowMs: 300, waitForRobotMs: 2000 });
    setTimeout(() => (robot.healthy = false), 150);
    setTimeout(() => (robot.healthy = true), 900);
    await run({ id: "m1", goal: { x: 0.8, y: 0 } }, {
      robot, signal: new AbortController().signal, setPhase: (p) => phases.push(p),
    });
    assert.ok(Math.hypot(robot.pose.x - 0.8, robot.pose.y) <= 0.05);
    assert.deepEqual(phases, ["waiting for robot", null]);
  } finally {
    clearInterval(robot.timer);
  }
});

test("navigation gives up (not retryable) if the robot stays unreachable", async () => {
  const robot = simRobot();
  robot.healthy = false;
  try {
    const run = createGoToGoalExecutor({ ...fastNav, waitForRobotMs: 200 });
    await assert.rejects(
      run({ id: "m1", goal: { x: 1, y: 0 } }, { robot, signal: new AbortController().signal }),
      (e) => /lost contact/.test(e.message) && e.retryable === false
    );
  } finally {
    clearInterval(robot.timer);
  }
});

// ---------- Robot safety stops ----------

/** Records what the robot publishes; connect/disconnect on demand. */
function fakeBridge() {
  const b = Object.assign(new EventEmitter(), {
    connected: true,
    sent: [],
    advertise() {},
    subscribe() {},
    publish(_topic, msg) { if (!b.connected) return false; b.sent.push(msg.linear.x || msg.angular.z ? "move" : "stop"); return true; },
  });
  return b;
}

test("watchdog stops the robot when moving commands stop arriving", async () => {
  const bridge = fakeBridge();
  const robot = new Robot("w1", bridge);
  try {
    const safety = [];
    robot.on("safety", (e) => safety.push(e.reason));
    robot.setVelocity(0.2, 0); // one command, never refreshed
    await sleep(800);
    assert.deepEqual(bridge.sent, ["move", "stop"]);
    assert.match(safety[0], /watchdog/);
  } finally {
    robot.dispose();
  }
});

test("a manual move is cancelled when the link drops, and stop is sent on reconnect", async () => {
  const bridge = fakeBridge();
  const robot = new Robot("w2", bridge);
  try {
    robot.move(0.2, 0, 5000);
    bridge.connected = false;
    bridge.emit("disconnected");
    assert.equal(robot.activeMove, null);

    bridge.sent.length = 0;
    bridge.connected = true;
    bridge.emit("connected");
    await sleep(250);
    assert.deepEqual(bridge.sent, ["stop"], "only a stop after reconnect, no resumed move");
  } finally {
    robot.dispose();
  }
});

test("stall replaces drive commands with stop; odom-loss drops position updates", async () => {
  const bridge = fakeBridge();
  let odomHandler;
  bridge.subscribe = (_t, _type, fn) => { odomHandler = fn; };
  const robot = new Robot("w3", bridge);
  try {
    robot.stall(200);
    robot.setVelocity(0.2, 0);
    assert.equal(bridge.sent.at(-1), "stop");
    await sleep(250);
    robot.setVelocity(0.2, 0);
    assert.equal(bridge.sent.at(-1), "move");

    const odom = { pose: { pose: { position: { x: 1, y: 2, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }, twist: { twist: { linear: { x: 0 }, angular: { z: 0 } } } };
    robot.loseOdom(200);
    odomHandler(odom);
    assert.equal(robot.pose, null);
    await sleep(250);
    odomHandler(odom);
    assert.equal(robot.pose.x, 1);
    assert.deepEqual(robot.activeFaults(), []);
  } finally {
    robot.dispose();
  }
});
