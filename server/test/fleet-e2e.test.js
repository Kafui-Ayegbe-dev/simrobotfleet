// End-to-end with three robots on the mock: spawn offsets, dispatching,
// two robots passing head-on, and the fleet emergency stop.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createGoToGoalExecutor } from "../src/navigation/goToGoal.js";
import { startStack, sleep } from "./helpers.js";

let s;
before(async () => {
  const executor = createGoToGoalExecutor({ maxLinear: 0.3, maxAngular: 3, kLinear: 1.5 });
  s = await startStack({ mockPort: 19097, fleet: 3, executor, managerOptions: { dispatchMs: 100 } });
  await sleep(200);
});
after(() => s.stop());

async function waitFor(fn, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error("timed out waiting");
}
const mission = async (id) => (await s.get(`/missions/${id}`)).body;
const send = async (body) => (await s.post("/missions", body)).json();

test("three robots, each starting at its own place on the map", async () => {
  const { body } = await s.get("/robots");
  assert.equal(body.count, 3);
  const at = Object.fromEntries(body.robots.map((r) => [r.id, [r.pose.x, r.pose.y]]));
  assert.deepEqual(at, { tb3_0: [0, 0], tb3_1: [0, 1.2], tb3_2: [0, -1.2] });
  assert.deepEqual(body.robots.map((r) => r.colorIndex), [0, 1, 2]);
});

test("auto missions are spread to the nearest robots and run in parallel", async () => {
  const a = await send({ x: 0.8, y: 1.4 });  // nearest tb3_1
  const b = await send({ x: 0.8, y: -1.4 }); // nearest tb3_2
  const c = await send({ x: 0.8, y: 0 });    // nearest tb3_0
  assert.deepEqual([a.robotId, b.robotId, c.robotId], ["tb3_1", "tb3_2", "tb3_0"]);
  assert.ok([a, b, c].every((m) => m.state === "active"), "all three start at once");

  for (const m of [a, b, c]) await waitFor(async () => (await mission(m.id)).state === "succeeded");
});

test("two robots driving head-on give way and pass without colliding", async () => {
  // Park tb3_0 out of the way first
  const park = await send({ robotId: "tb3_0", x: 1.6, y: 0 });
  await waitFor(async () => (await mission(park.id)).state === "succeeded");

  // tb3_1 and tb3_2 head straight at each other along x = 0.8
  const [r1, r2] = [s.robots[1], s.robots[2]];
  const up = await send({ robotId: "tb3_2", x: 0.8, y: 1.6 });
  const down = await send({ robotId: "tb3_1", x: 0.8, y: -1.6 });

  let minGap = Infinity;
  let gaveWay = false;
  const watch = setInterval(async () => {
    minGap = Math.min(minGap, Math.hypot(r1.pose.x - r2.pose.x, r1.pose.y - r2.pose.y));
    if (r1.missionId || r2.missionId) {
      const [a, b] = [s.missions.get(up.id), s.missions.get(down.id)];
      if (/giving way/.test(a?.phase ?? "") || /giving way/.test(b?.phase ?? "")) gaveWay = true;
    }
  }, 25);
  try {
    for (const m of [up, down]) await waitFor(async () => (await mission(m.id)).state === "succeeded", 40_000);
  } finally {
    clearInterval(watch);
  }
  assert.ok(gaveWay, "at least one robot should have given way");
  assert.ok(minGap > 0.2, `robots came within ${minGap.toFixed(2)} m of each other`);
});

test("fleet stop halts every robot and cancels all missions, assigned or not", async () => {
  const ms = [];
  for (const [x, y] of [[-1, 1], [-1, -1], [1, 1], [1, -1], [2, 0]]) ms.push(await send({ x, y }));
  assert.ok(ms.some((m) => m.robotId === null), "some missions wait in the fleet queue");
  await sleep(300);

  const res = await (await s.post("/fleet/stop")).json();
  assert.deepEqual(res.stopped.sort(), ["tb3_0", "tb3_1", "tb3_2"]);
  assert.deepEqual(res.cancelledMissions.sort(), ms.map((m) => m.id).sort());
  await sleep(300);
  const { body } = await s.get("/robots");
  assert.ok(body.robots.every((r) => r.state === "idle"), JSON.stringify(body.robots.map((r) => r.state)));
});

test("a parked robot sitting on the goal: the mission fails as blocked, not stuck forever", async () => {
  const { createGoToGoalExecutor } = await import("../src/navigation/goToGoal.js");
  const { AVOIDANCE } = await import("../src/config/index.js");
  const executor = createGoToGoalExecutor({ maxLinear: 0.3, maxAngular: 3, kLinear: 1.5, avoidance: { ...AVOIDANCE, maxAvoidMs: 1500 } });
  const t = await startStack({ mockPort: 19099, fleet: 2, executor, managerOptions: { maxAttempts: 1 } });
  try {
    await sleep(200);
    // tb3_1 is parked at (0, 1.2); send tb3_0 right onto it
    const m = await (await t.post("/missions", { robotId: "tb3_0", x: 0, y: 1.2 })).json();
    const done = await waitFor(async () => {
      const x = (await t.get(`/missions/${m.id}`)).body;
      return x.state === "failed" && x;
    }, 20_000);
    assert.match(done.error, /blocked by tb3_1/);
  } finally {
    await t.stop();
  }
});
