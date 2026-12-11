// The RoboOps demo, staged scene by scene, for recording the video.
//
//   node tools/demo.js              # run every scene, back to back
//   node tools/demo.js --pause      # wait for Enter before each scene (easier to record)
//   node tools/demo.js --scene 3    # just one scene
//   node tools/demo.js http://host:3000
//
// Needs 3 robots (the default). Restart the sim first so the robots start at
// their spawn points. Each scene prints a cue: what's about to happen and what
// to point out, so you can narrate over it. See docs/demo.md for the shot list.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const sceneArg = args.includes("--scene") ? Number(args[args.indexOf("--scene") + 1]) : null;
const BASE = args.find((a) => /^https?:/.test(a)) ?? "http://localhost:3000";
const here = path.dirname(fileURLToPath(import.meta.url));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, p, body) => {
  const res = await fetch(BASE + p, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${JSON.stringify(json)}`);
  return json;
};
const post = (p, body) => call("POST", p, body);
const get = (p) => call("GET", p);
const send = (x, y, robotId) => post("/missions", robotId ? { x, y, robotId } : { x, y });

async function waitFor(check, timeoutMs = 120_000, everyMs = 300) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return true;
    await sleep(everyMs);
  }
  throw new Error("timed out waiting for the scene to finish");
}
const missionDone = (id) => async () => ["succeeded", "failed", "cancelled"].includes((await get(`/missions/${id}`)).state);
const allDone = (ids) => async () => (await Promise.all(ids.map((id) => missionDone(id)()))).every(Boolean);
const noOpenMissions = async () =>
  !(await get("/missions")).missions.some((m) => ["queued", "active", "retrying"].includes(m.state));

function cue(n, title, lines) {
  console.log(`\n━━ Scene ${n}: ${title} ━━`);
  for (const l of lines) console.log(`   ${l}`);
}

const SCENES = [
  {
    title: "Dispatching",
    say: [
      "Five missions go to the fleet without naming a robot.",
      "Point out: each goes to the nearest free robot; the rest wait in the fleet queue (dashboard: 'waiting for a robot').",
    ],
    async run() {
      const goals = [[1.6, 1.4], [1.6, -1.4], [1.4, 0.1], [-1.2, 1.6], [-1.2, -1.6]];
      const ids = [];
      for (const [x, y] of goals) ids.push((await send(x, y)).id);
      await waitFor(allDone(ids));
    },
  },
  {
    title: "Giving way",
    say: [
      "tb3_1 and tb3_2 line up on the same lane, then swap places: straight at each other.",
      "Point out: tb3_2 stops and shows 'giving way to tb3_1'; tb3_1 drives around it. No collision, no deadlock.",
    ],
    async run() {
      // Line up: tb3_0 out of the way, tb3_1 and tb3_2 facing each other on the same lane
      const setup = [await send(-1.6, 0, "tb3_0"), await send(1.0, 1.5, "tb3_1"), await send(1.0, -1.5, "tb3_2")];
      await waitFor(allDone(setup.map((m) => m.id)));
      await sleep(1000);
      // Swap them: straight at each other
      const a = await send(1.0, -1.5, "tb3_1");
      const b = await send(1.0, 1.5, "tb3_2");
      await waitFor(allDone([a.id, b.id]));
    },
  },
  {
    title: "Recovery",
    say: [
      "tb3_0 heads off, and its wheels are stalled for 8 seconds.",
      "Point out: no progress, the attempt fails, the mission shows 'retrying' and then succeeds on attempt 2.",
      "Then the connection to every robot drops for 5 seconds mid-mission.",
      "Point out: the alert banner, robots fading in the 3D view, missions 'waiting for robot', then carrying on.",
    ],
    async run() {
      const m1 = await send(-1.6, 0, "tb3_0");
      await sleep(1500);
      await post("/faults", { type: "stall", robotId: "tb3_0", durationMs: 8000 });
      await waitFor(missionDone(m1.id));

      const m2 = await send(1.6, -1.0, "tb3_0");
      const m3 = await send(-0.6, 1.8, "tb3_2");
      await sleep(2500);
      await post("/faults", { type: "disconnect", durationMs: 5000 });
      await waitFor(allDone([m2.id, m3.id]));
    },
  },
  {
    title: "Emergency stop",
    say: [
      "Six missions are queued across the fleet, then the red button is pressed.",
      "Point out: every robot halts and every mission is cancelled, assigned or still waiting.",
    ],
    async run() {
      for (const [x, y] of [[0, 1.8], [0, -1.8], [1.8, 0.8], [-1.8, 0.8], [1.8, -0.8], [-1.8, -0.8]]) await send(x, y);
      await sleep(4000);
      const r = await post("/fleet/stop");
      console.log(`   → stopped ${r.stopped.join(", ")}; cancelled ${r.cancelledMissions.length} missions`);
      await sleep(2000);
    },
  },
  {
    title: "Finale: the Christmas tree",
    say: [
      "Each robot gets its own part of a drawing and they work at the same time.",
      "Tick 'Hide finished goals' in the viewer and look straight down. Speed this part up in the edit.",
    ],
    async run() {
      // Bring everyone home first so the drawing starts from the spawn points
      const homes = [[0, 0, "tb3_0"], [0, 1.2, "tb3_1"], [0, -1.2, "tb3_2"]];
      const ids = [];
      for (const [x, y, r] of homes) ids.push((await send(x, y, r)).id);
      await waitFor(allDone(ids));
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [path.join(here, "draw-christmas-tree.js"), BASE], { stdio: "inherit" });
        child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tree script exited ${code}`))));
      });
      await waitFor(noOpenMissions, 300_000);
    },
  },
];

// ---------- Run ----------

const { robots } = await get("/robots");
const ids = robots.map((r) => r.id);
if (!["tb3_0", "tb3_1", "tb3_2"].every((id) => ids.includes(id))) {
  console.error(`The demo needs 3 robots (tb3_0..tb3_2); the server has: ${ids.join(", ") || "none"}.`);
  process.exit(1);
}
console.log("Waiting for all robots to report their position…");
await waitFor(async () => (await get("/robots")).robots.every((r) => r.state === "idle" || r.state === "moving"), 30_000);

const rl = flag("--pause") ? createInterface({ input: process.stdin, output: process.stdout }) : null;
const chosen = SCENES.map((s, i) => [i + 1, s]).filter(([n]) => sceneArg == null || n === sceneArg);

for (const [n, scene] of chosen) {
  cue(n, scene.title, scene.say);
  if (rl) await rl.question("   Press Enter to start… ");
  const t0 = Date.now();
  await scene.run();
  console.log(`   ✓ done in ${Math.round((Date.now() - t0) / 1000)} s`);
  await sleep(1500);
}
rl?.close();
console.log("\nDemo finished.");
