// Builds the Express app. Kept separate from index.js so tests can
// create an app without starting a real server.
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import express from "express";
import { prettyJson } from "./api/middleware/prettyJson.js";
import { healthRoutes } from "./api/routes/health.js";
import { robotRoutes } from "./api/routes/robot.js";
import { missionRoutes } from "./api/routes/missions.js";
import { faultRoutes } from "./api/routes/faults.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const VIEWER_DIR = path.resolve(here, "../../viewer");
const DASHBOARD_DIR = path.resolve(here, "../../dashboard/dist");
// three.js is served from node_modules, so the viewer needs no CDN or build step
const THREE_DIR = path.resolve(path.dirname(createRequire(import.meta.url).resolve("three")), "..");

export function createApp({ bridge, robots, missions, telemetry, faults, faultsEnabled = false }) {
  const app = express();
  app.use(express.json());
  app.use(prettyJson);

  const byId = new Map(robots.map((r) => [r.id, r]));
  const defaultRobot = robots[0];
  const oneRobot = robotRoutes({ telemetry, missions });

  app.use("/health", healthRoutes({ bridge }));

  // Fleet
  app.get("/robots", (_req, res) => {
    res.json({ count: robots.length, robots: robots.map((r) => r.status()) });
  });

  // Fleet emergency stop: every robot halts, every open mission is cancelled
  app.post("/fleet/stop", (_req, res) => {
    const cancelledMissions = missions.cancelEverything();
    const stopped = robots.filter((r) => r.stop()).map((r) => r.id);
    res.status(stopped.length === robots.length ? 200 : 503).json({ stopped, cancelledMissions });
  });
  app.use(
    "/robots/:id",
    (req, res, next) => {
      req.robot = byId.get(req.params.id);
      if (!req.robot) return res.status(404).json({ error: `Unknown robot "${req.params.id}"` });
      next();
    },
    oneRobot
  );

  // Legacy single-robot routes -> default robot
  app.use("/robot", (req, _res, next) => { req.robot = defaultRobot; next(); }, oneRobot);

  app.use("/missions", missionRoutes({ missions }));
  app.use("/faults", faultRoutes({ faults, enabled: Boolean(faults && faultsEnabled), defaultRobotId: defaultRobot.id }));

  // 3D / VR viewer
  app.use("/viewer", express.static(VIEWER_DIR));
  app.use("/vendor/three", express.static(THREE_DIR));

  // Operator dashboard (React). Built with: cd dashboard && npm install && npm run build
  app.use("/dashboard", express.static(DASHBOARD_DIR));
  app.get("/dashboard*", (_req, res) => {
    const index = path.join(DASHBOARD_DIR, "index.html");
    if (fs.existsSync(index)) return res.sendFile(index);
    res
      .status(503)
      .type("html")
      .send(
        "<p>The dashboard hasn't been built yet. Run <code>cd dashboard &amp;&amp; npm install &amp;&amp; npm run build</code>, " +
          "then reload. (Or use <code>npm run dev</code> in that folder while working on it.)</p>"
      );
  });

  app.get("/", (_req, res) => res.redirect(fs.existsSync(DASHBOARD_DIR) ? "/dashboard/" : "/viewer/"));

  app.use((_req, res) => res.status(404).json({ error: "Not found" }));

  // Malformed JSON bodies and anything unexpected
  app.use((err, _req, res, _next) => {
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON body" });
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
