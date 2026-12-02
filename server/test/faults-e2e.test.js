// End-to-end: inject faults through /faults while missions run against the
// mock robot, and check the system recovers.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createGoToGoalExecutor } from "../src/navigation/goToGoal.js";
import { startStack, sleep } from "./helpers.js";

let s;
before(async () => {
  const executor = createGoToGoalExecutor({
    maxLinear: 0.4, maxAngular: 4, kLinear: 2,
    stuckWindowMs: 1000,  // notice a stall quickly (longer than a turn on the spot)
    waitForRobotMs: 4000, // ride out short outages
  });
  s = await startStack({ mockPort: 19094, executor, managerOptions: { retryDelayMs: 200, holdCheckMs: 100 } });
});
after(() => s.stop());

async function waitFor(fn, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error("timed out waiting");
}
const mission = async (id) => (await s.get(`/missions/${id}`)).body;

test("GET /faults lists types; bad requests are rejected", async () => {
  const { body } = await s.get("/faults");
  assert.equal(body.enabled, true);
  assert.deepEqual(body.types, ["disconnect", "odom-loss", "stall"]);

  assert.equal((await s.post("/faults", { type: "meteor" })).status, 400);
  assert.equal((await s.post("/faults", { type: "stall", durationMs: 99_999 })).status, 400);
  assert.equal((await s.post("/faults", { type: "stall", robotId: "ghost" })).status, 404);
});

test("connection drop mid-mission: the mission pauses, then finishes", async () => {
  const m = await (await s.post("/missions", { x: 1.2, y: 0.4 })).json();
  await sleep(400);

  const res = await s.post("/faults", { type: "disconnect", durationMs: 1500 });
  assert.equal(res.status, 201);

  const paused = await waitFor(async () => {
    const x = await mission(m.id);
    return x.phase === "waiting for robot" && x;
  }, 3000);
  assert.equal(paused.state, "active");

  const done = await waitFor(async () => {
    const x = await mission(m.id);
    return x.state === "succeeded" && x;
  });
  assert.equal(done.attempt, 1, "an outage shouldn't cost an attempt");
  assert.equal(done.phase, undefined);
});

test("stalled robot: no progress, attempt fails, mission is retried and succeeds", async () => {
  const m = await (await s.post("/missions", { x: -0.6, y: 0.8 })).json();
  await (await s.post("/faults", { type: "stall", durationMs: 1800 })).json();

  const done = await waitFor(async () => {
    const x = await mission(m.id);
    return (x.state === "succeeded" || x.state === "failed") && x;
  });
  assert.equal(done.state, "succeeded");
  assert.ok(done.attempt >= 2, `expected a retry, got attempt ${done.attempt}`);
  assert.match(done.history.find((h) => h.state === "retrying").error, /no progress/);
});

test("position loss: robot shows stale, mission pauses and recovers", async () => {
  const m = await (await s.post("/missions", { x: 0, y: 0 })).json();
  await sleep(300);
  await s.post("/faults", { type: "odom-loss", durationMs: 2500 });

  await waitFor(async () => (await s.get("/robots/tb3_0/status")).body.state === "stale", 4000);
  const { body: st } = await s.get("/robots/tb3_0/status");
  assert.deepEqual(st.faults.map((f) => f.type), ["odom-loss"]);

  const done = await waitFor(async () => {
    const x = await mission(m.id);
    return x.state === "succeeded" && x;
  });
  assert.equal(done.attempt, 1);
});

test("queued missions are held while the link is down, then run", async () => {
  await s.post("/faults", { type: "disconnect", durationMs: 1500 });
  await waitFor(async () => (await s.get("/robots/tb3_0/status")).body.connected === false, 2000);

  const m = await (await s.post("/missions", { x: 0.5, y: -0.5 })).json();
  assert.equal(m.state, "queued");
  assert.equal(m.onHold, true);

  await waitFor(async () => (await mission(m.id)).state === "succeeded");
});

test("DELETE /faults ends faults early", async () => {
  await s.post("/faults", { type: "disconnect", durationMs: 20_000 });
  await waitFor(async () => (await s.get("/robots/tb3_0/status")).body.connected === false, 2000);
  const { body } = await s.del("/faults");
  assert.deepEqual(body.active, []);
  await waitFor(async () => (await s.get("/robots/tb3_0/status")).body.connected === true, 3000);
});

test("faults can be turned off", async () => {
  const off = await startStack({ mockPort: 19095, faultsEnabled: false });
  try {
    assert.equal((await off.get("/faults")).body.enabled, false);
    assert.equal((await off.post("/faults", { type: "stall" })).status, 403);
  } finally {
    await off.stop();
  }
});
