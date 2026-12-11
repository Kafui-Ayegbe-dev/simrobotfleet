// Fake rosbridge for testing the API without Docker/ROS.
// Simulates any number of robots: each topic namespace (/tb3_0, /tb3_1, ... or
// none) is its own robot, created the first time a client subscribes to its
// /odom or publishes to its /cmd_vel. Each one integrates /cmd_vel into a pose
// and publishes /odom at 20 Hz.
//
// Like turtlebot3_fake_node, every robot starts at (0, 0) of its own odom frame
// and keeps executing its last command until it gets a new one.
//
// Run standalone: npm run mock   (then npm start in another terminal)
// Or import startMockRosbridge() from tests.
import { WebSocketServer } from "ws";
import { fileURLToPath } from "node:url";

const DT = 0.05;
const nsOf = (topic) => topic.slice(0, topic.lastIndexOf("/")); // "/tb3_1/odom" -> "/tb3_1", "/odom" -> ""

export function startMockRosbridge(port = 9090) {
  const wss = new WebSocketServer({ port });
  const robots = new Map(); // ns -> { x, y, yaw, v, w, subscribers: Set<ws> }

  const robot = (ns) => {
    if (!robots.has(ns)) robots.set(ns, { x: 0, y: 0, yaw: 0, v: 0, w: 0, subscribers: new Set() });
    return robots.get(ns);
  };

  wss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m.op === "subscribe" && m.topic?.endsWith("/odom")) robot(nsOf(m.topic)).subscribers.add(ws);
      if (m.op === "publish" && m.topic?.endsWith("/cmd_vel")) {
        const r = robot(nsOf(m.topic));
        r.v = m.msg.linear.x;
        r.w = m.msg.angular.z;
      }
    });
    ws.on("close", () => {
      for (const r of robots.values()) r.subscribers.delete(ws);
    });
  });

  const tick = setInterval(() => {
    for (const [ns, r] of robots) {
      r.yaw += r.w * DT;
      r.x += r.v * Math.cos(r.yaw) * DT;
      r.y += r.v * Math.sin(r.yaw) * DT;
      if (!r.subscribers.size) continue;
      const msg = JSON.stringify({
        op: "publish",
        topic: `${ns}/odom`,
        msg: {
          pose: { pose: {
            position: { x: r.x, y: r.y, z: 0 },
            orientation: { x: 0, y: 0, z: Math.sin(r.yaw / 2), w: Math.cos(r.yaw / 2) },
          } },
          twist: { twist: { linear: { x: r.v, y: 0, z: 0 }, angular: { x: 0, y: 0, z: r.w } } },
        },
      });
      for (const ws of r.subscribers) ws.send(msg);
    }
  }, DT * 1000);

  return {
    wss,
    robots,
    close: () => new Promise((resolve) => { clearInterval(tick); wss.close(resolve); }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.MOCK_PORT ?? 9090);
  startMockRosbridge(port);
  console.log(`Mock rosbridge on ws://localhost:${port} (simulates every robot namespace it's asked about)`);
}
