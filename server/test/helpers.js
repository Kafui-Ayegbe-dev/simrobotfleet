// Spins up the full stack (mock rosbridge + bridge + robot + missions +
// telemetry + HTTP + Socket.IO) on free ports, for tests.
import http from "node:http";
import { once } from "node:events";
import { startMockRosbridge } from "../tools/mock-rosbridge.js";
import { RosBridge } from "../src/ros/rosbridge.js";
import { Robot } from "../src/robots/Robot.js";
import { MissionManager } from "../src/missions/MissionManager.js";
import { TelemetryBuffer } from "../src/telemetry/TelemetryBuffer.js";
import { createApp } from "../src/app.js";
import { attachRealtime } from "../src/realtime/socket.js";
import { FaultInjector } from "../src/faults/FaultInjector.js";
import { fleetConfig } from "../src/config/index.js";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * fleet: number of robots. Leave out for the original single robot (tb3_0, no
 * namespace); give a number for tb3_0..tb3_{n-1} with namespaces and spawn offsets.
 */
export async function startStack({ mockPort, executor, managerOptions = {}, faultsEnabled = true, fleet } = {}) {
  const mock = startMockRosbridge(mockPort);
  const bridge = new RosBridge(`ws://localhost:${mockPort}`, { reconnectMs: 100 });
  bridge.connect();
  await once(bridge, "connected");

  const robots = fleet
    ? fleetConfig(fleet).map(({ id, ...opts }) => new Robot(id, bridge, opts))
    : [new Robot("tb3_0", bridge)];
  const robot = robots[0];
  const telemetry = new TelemetryBuffer({ robots });
  const missions = new MissionManager({ robots, ...(executor && { executor }), ...managerOptions });
  const faults = new FaultInjector({ bridge, robots });

  const server = http.createServer(createApp({ bridge, robots, missions, telemetry, faults, faultsEnabled }));
  const realtime = attachRealtime(server, { robots, missions });
  server.listen(0);
  await once(server, "listening");
  await sleep(200); // let the first /odom arrive

  const base = `http://localhost:${server.address().port}`;

  const post = (path, body) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const get = async (path) => {
    const res = await fetch(base + path);
    return { status: res.status, body: await res.json() };
  };

  async function stop() {
    missions.dispose();
    for (const r of robots) r.dispose();
    bridge.removeAllListeners();
    bridge.connect = () => {}; // stop the reconnect loop
    clearTimeout(bridge.reconnectTimer);
    bridge.ws?.terminate();
    realtime.close();
    server.close();
    await mock.close();
  }

  const del = async (path) => {
    const res = await fetch(base + path, { method: "DELETE" });
    return { status: res.status, body: await res.json() };
  };

  return { base, bridge, robot, robots, missions, telemetry, faults, post, get, del, stop };
}
