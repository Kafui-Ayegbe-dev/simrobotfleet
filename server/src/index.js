// Entry point: connect to rosbridge, create the fleet, missions and telemetry,
// then start the HTTP(S) server.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import { config, fleetConfig } from "./config/index.js";
import { RosBridge } from "./ros/rosbridge.js";
import { Robot } from "./robots/Robot.js";
import { createApp } from "./app.js";
import { attachRealtime } from "./realtime/socket.js";
import { MissionManager } from "./missions/MissionManager.js";
import { TelemetryBuffer } from "./telemetry/TelemetryBuffer.js";
import { createGoToGoalExecutor } from "./navigation/goToGoal.js";
import { FaultInjector } from "./faults/FaultInjector.js";

const bridge = new RosBridge(config.rosbridgeUrl, { reconnectMs: config.rosbridgeReconnectMs });
bridge.on("connected", () => console.log(`[rosbridge] connected to ${config.rosbridgeUrl}`));
bridge.on("disconnected", () => console.warn("[rosbridge] disconnected, retrying..."));
bridge.on("error", (e) => console.warn(`[rosbridge] ${e.code ?? e.message}`));
bridge.connect();

const robots = fleetConfig().map(({ id, ...opts }) => new Robot(id, bridge, opts));
console.log(`[fleet] ${robots.map((r) => `${r.id} (${r.namespace ?? r.cmdTopic.replace("/cmd_vel", "")})`).join(", ")}`);
const telemetry = new TelemetryBuffer({ robots });
const missions = new MissionManager({ robots, executor: createGoToGoalExecutor() });
// Log state changes (not every progress note)
const lastLogged = new Map();
missions.on("update", (m) => {
  const key = `${m.state}|${m.phase ?? ""}|${m.attempt}`;
  if (lastLogged.get(m.id) === key) return;
  lastLogged.set(m.id, key);
  const reason = m.history.at(-1)?.error ?? m.error;
  const extra = [m.phase, m.state === "retrying" ? `attempt ${m.attempt}/${m.maxAttempts} failed` : null, reason]
    .filter(Boolean)
    .join(": ");
  const who = m.robotId ?? "fleet";
  console.log(`[mission] ${m.id} ${who} ${m.state} -> (${m.goal.x}, ${m.goal.y})${extra ? ` (${extra})` : ""}`);
});
for (const r of robots) r.on("safety", ({ reason }) => console.warn(`[safety] ${r.id}: ${reason}`));

const faults = new FaultInjector({ bridge, robots });
const app = createApp({ bridge, robots, missions, telemetry, faults, faultsEnabled: config.faultsEnabled });

const useHttps = Boolean(config.httpsKey && config.httpsCert);
const server = useHttps
  ? https.createServer({ key: fs.readFileSync(config.httpsKey), cert: fs.readFileSync(config.httpsCert) }, app)
  : http.createServer(app);

attachRealtime(server, { robots, missions });

server.listen(config.port, () => {
  const scheme = useHttps ? "https" : "http";
  console.log(`RoboOps server on ${scheme}://localhost:${config.port}`);
  console.log(`Dashboard:       ${scheme}://localhost:${config.port}/dashboard/`);
  console.log(`Viewer:          ${scheme}://localhost:${config.port}/viewer/`);
  for (const ip of lanAddresses()) console.log(`On your network: ${scheme}://${ip}:${config.port}/viewer/`);
});

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
}
