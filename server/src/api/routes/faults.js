// Fault testing API. Turned off with ROBOOPS_FAULTS=off.
//   GET    /faults   { enabled, types, active: [...] }
//   POST   /faults   { type, durationMs, robotId? }  -> 201 { type, until, robotId? }
//   DELETE /faults   end all faults now
import { Router } from "express";
import { FAULT_TYPES, FaultError } from "../../faults/FaultInjector.js";

export function faultRoutes({ faults, enabled, defaultRobotId }) {
  const router = Router();

  router.get("/", (_req, res) => {
    res.json({ enabled, types: FAULT_TYPES, active: enabled ? faults.active() : [] });
  });

  router.use((_req, res, next) => {
    if (!enabled) return res.status(403).json({ error: "Fault testing is turned off (ROBOOPS_FAULTS=off)." });
    next();
  });

  router.post("/", (req, res) => {
    const { type, durationMs = 5000, robotId = defaultRobotId } = req.body ?? {};
    try {
      res.status(201).json(faults.inject({ type, durationMs, robotId }));
    } catch (e) {
      if (e instanceof FaultError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  });

  router.delete("/", (_req, res) => {
    faults.clear();
    res.json({ cleared: true, active: faults.active() });
  });

  return router;
}
