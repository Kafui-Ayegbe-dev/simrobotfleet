// The fleet draws a Christmas tree together. Watch it in the viewer from above.
//
//   node tools/draw-christmas-tree.js                 # server on localhost:3000
//   node tools/draw-christmas-tree.js http://host:3000
//
// Each robot gets its own part, queued as missions pinned to it, so all three
// draw at the same time:
//   tb3_1 (starts near the top)    left side, top to bottom, then the trunk's base
//   tb3_2 (starts at the bottom)   right side, bottom to top, then the star
//   tb3_0 (starts in the middle)   a zigzag garland inside the tree
// With fewer robots, the parts are shared out between the ones there are.
// Coordinates are metres on the shared map, "up" being +y. The robots' trails
// are the drawing; the faded flags are the finished missions.

const BASE = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "http://localhost:3000";

// Tree outline, left half, from the tip down (the right half mirrors it)
const LEFT = [
  [0, 1.8],          // tip
  [-0.5, 1.1], [-0.25, 1.15],   // top tier
  [-0.8, 0.35], [-0.4, 0.4],    // middle tier
  [-1.1, -0.55], [-0.2, -0.55], // bottom tier
  [-0.2, -1.1],                 // trunk
];
const mirror = ([x, y]) => [-x, y];

// Five-pointed star above the tip
function star(cx, cy, outer = 0.26, inner = 0.11) {
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((-54 + i * 36) * Math.PI) / 180; // start at the lower-right point
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

const PARTS = [
  { robot: "tb3_1", name: "left side and trunk", points: [...LEFT, [0.2, -1.1]] },
  {
    robot: "tb3_2",
    name: "right side and star",
    points: [...LEFT.slice(1).map(mirror).reverse(), [0, 1.8], ...star(0, 2.12)],
  },
  {
    robot: "tb3_0",
    name: "garland",
    points: [[-0.6, -0.3], [0.55, -0.15], [-0.35, 0.2], [0.3, 0.45], [-0.1, 0.7]],
  },
];

const round = (n) => Number(n.toFixed(3));

const { robots } = await fetch(`${BASE}/robots`).then((r) => r.json());
const ids = robots.map((r) => r.id);
if (!ids.length) throw new Error("No robots: is the server running?");

let total = 0;
for (const [i, part] of PARTS.entries()) {
  const robotId = ids.includes(part.robot) ? part.robot : ids[i % ids.length];
  for (const [x, y] of part.points) {
    const res = await fetch(`${BASE}/missions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ robotId, x: round(x), y: round(y) }),
    });
    if (!res.ok) throw new Error(`mission failed: ${res.status} ${await res.text()}`);
    total++;
  }
  console.log(`${robotId}: ${part.name} (${part.points.length} points)`);
}
console.log(`Queued ${total} missions. Stop everything with: curl -X POST ${BASE}/fleet/stop`);
