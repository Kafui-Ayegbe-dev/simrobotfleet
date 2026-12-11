// Milestone 6: the dispatcher and robot-to-robot avoidance, without ROS or HTTP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { MissionManager } from "../src/missions/MissionManager.js";
import { computeCommand } from "../src/navigation/goToGoal.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bot = (id, x, y, extra = {}) => Object.assign(new EventEmitter(), { id, pose: { x, y, yaw: 0 }, healthy: true, ...extra });

/** Executor you finish by hand. */
function manual() {
  const done = new Map();
  const executor = (m, { signal }) =>
    new Promise((resolve) => {
      done.set(m.id, resolve);
      signal.addEventListener("abort", resolve, { once: true });
    });
  return { executor, done };
}

// ---------- Dispatcher ----------

test("an auto mission goes to the nearest free robot", () => {
  const robots = [bot("a", 0, 0), bot("b", 3, 0), bot("c", 0, 3)];
  const m = new MissionManager({ robots, executor: manual().executor });
  try {
    const mission = m.create({ goal: { x: 2.5, y: 0.2 } });
    assert.equal(mission.robotId, "b");
    assert.equal(mission.assignment, "auto");
    assert.equal(mission.state, "active");
    assert.equal(mission.history.find((h) => h.state === "assigned").robotId, "b");
  } finally {
    m.dispose();
  }
});

test("auto missions spread across free robots, then queue for the fleet", () => {
  const robots = [bot("a", 0, 0), bot("b", 3, 0)];
  const m = new MissionManager({ robots, executor: manual().executor });
  try {
    const one = m.create({ goal: { x: 0.1, y: 0 } });
    const two = m.create({ goal: { x: 0.2, y: 0 } }); // a is busy, so b takes it
    const three = m.create({ goal: { x: 0.3, y: 0 } }); // nobody free
    assert.deepEqual([one.robotId, two.robotId, three.robotId], ["a", "b", null]);
    assert.equal(three.state, "queued");
    assert.equal(m.queuePosition(three), 1);
  } finally {
    m.dispose();
  }
});

test("the first robot to finish takes the next fleet mission", async () => {
  const { executor, done } = manual();
  const robots = [bot("a", 0, 0), bot("b", 3, 0)];
  const m = new MissionManager({ robots, executor });
  try {
    const one = m.create({ goal: { x: 0, y: 0 } });   // a
    const two = m.create({ goal: { x: 3, y: 0 } });   // b
    const three = m.create({ goal: { x: 0, y: 1 } }); // waits
    done.get(two.id)();                               // b finishes first
    await sleep(10);
    assert.equal(three.robotId, "b");
    assert.equal(three.state, "active");
    assert.equal(one.state, "active");
  } finally {
    m.dispose();
  }
});

test("pinned missions only go to their robot; offline robots get no work", async () => {
  const robots = [bot("a", 0, 0), bot("b", 3, 0, { healthy: false })];
  const m = new MissionManager({ robots, executor: manual().executor, dispatchMs: 20 });
  try {
    const pinned = m.create({ robotId: "a", goal: { x: 3, y: 0 } });
    assert.equal(pinned.robotId, "a");
    assert.equal(pinned.assignment, "pinned");

    const auto = m.create({ goal: { x: 3, y: 0 } }); // b is nearest but offline; a is busy
    assert.equal(auto.robotId, null);

    robots[1].healthy = true; // b comes online: the periodic dispatch hands it over
    await sleep(80);
    assert.equal(auto.robotId, "b");
  } finally {
    m.dispose();
  }
});

test("cancelEverything clears robot queues and the fleet queue", () => {
  const robots = [bot("a", 0, 0)];
  const m = new MissionManager({ robots, executor: manual().executor });
  try {
    const one = m.create({ goal: { x: 1, y: 0 } });
    const two = m.create({ robotId: "a", goal: { x: 2, y: 0 } });
    const three = m.create({ goal: { x: 3, y: 0 } });
    const ids = m.cancelEverything();
    assert.deepEqual(ids.sort(), [one.id, two.id, three.id].sort());
    assert.equal(two.state, "cancelled");
    assert.equal(three.state, "cancelled");
  } finally {
    m.dispose();
  }
});

// ---------- Avoidance ----------

const here = { x: 0, y: 0, yaw: 0 };
const farGoal = { x: 5, y: 0 };

test("a higher-ranked robot on a mission close in front: stop and wait", () => {
  const c = computeCommand(here, farGoal, undefined, [{ id: "a", x: 0.4, y: 0.1, rightOfWay: true }]);
  assert.equal(c.linear, 0);
  assert.equal(c.angular, 0);
  assert.deepEqual(c.avoiding, { id: "a", mode: "waiting" });
});

test("a robot in the way: go around it, passing on its right", () => {
  const c = computeCommand(here, farGoal, undefined, [{ id: "b", x: 0.45, y: 0, rightOfWay: false }]);
  assert.deepEqual(c.avoiding, { id: "b", mode: "around" });
  assert.ok(c.angular < 0, "turns right to pass it");
});

test("once alongside it, drive forward around it", () => {
  // The other robot is now 90° to our left: the tangent is straight ahead
  const c = computeCommand(here, farGoal, undefined, [{ id: "b", x: 0.05, y: 0.4, rightOfWay: false }]);
  assert.ok(c.linear > 0, "keeps moving");
});

test("robots behind, beside the path or far away don't change the plan", () => {
  const free = computeCommand(here, farGoal);
  for (const o of [{ x: -0.3, y: 0 }, { x: 2, y: 0 }, { x: 0.1, y: -0.5 }]) {
    const c = computeCommand(here, farGoal, undefined, [{ id: "b", rightOfWay: false, ...o }]);
    assert.deepEqual(c, free, JSON.stringify(o));
  }
});

test("a robot well beyond the goal is ignored", () => {
  const c = computeCommand(here, { x: 0.2, y: 0 }, undefined, [{ id: "b", x: 0.58, y: 0, rightOfWay: false }]);
  assert.equal(c.avoiding, null);
});
