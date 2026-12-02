// Creates, queues and tracks missions. Each robot runs one mission at a time;
// the rest wait in a first-in, first-out queue.
//
// Lifecycle:
//   queued -> active -> succeeded | failed | cancelled
//                 \-> retrying -> active ...      (after a failure, while attempts remain)
//   queued -> cancelled
//
// HOW A MISSION RUNS
// The manager doesn't know how to drive a robot. It hands the active mission
// to an `executor`:
//
//   executor(mission, { robot, signal, setPhase }) -> Promise
//     resolve        => mission "succeeded"
//     reject(err)    => attempt failed: retried, or "failed" once attempts run out
//                       (err.retryable === false => fail straight away, no retry)
//     signal aborted => mission was cancelled; stop the robot and return
//     setPhase(text) => optional progress note shown to clients, e.g.
//                       "waiting for robot"; setPhase(null) clears it
//
// The server uses the go-to-goal executor (src/navigation/goToGoal.js), which
// actually drives the robot. The built-in default just waits until cancelled,
// which is handy in tests.
//
// RECOVERY
// - Retries: up to `maxAttempts` tries, waiting retryDelayMs, 2x, 4x... between them.
// - Holding: a mission only starts when its robot is ready (connected and
//   reporting its position). While it isn't, the queue is "on hold" and
//   resumes by itself when the robot comes back.
//
// Events:
//   "update" (mission)   whenever a mission is created or changes
import { EventEmitter } from "node:events";
import { MISSIONS } from "../config/index.js";
import { iso } from "../utils/format.js";

export const FINAL_STATES = new Set(["succeeded", "failed", "cancelled"]);
export const OPEN_STATES = new Set(["queued", "active", "retrying"]);

const waitUntilCancelled = (_mission, { signal }) =>
  new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));

// A robot without a `healthy` flag (e.g. a test double) counts as ready.
const defaultIsReady = (robot) => robot.healthy ?? true;

const delay = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });

export class MissionError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export class MissionManager extends EventEmitter {
  constructor({
    robots,
    executor = waitUntilCancelled,
    keepFinished = MISSIONS.keepFinished,
    maxAttempts = MISSIONS.maxAttempts,
    retryDelayMs = MISSIONS.retryDelayMs,
    holdCheckMs = MISSIONS.holdCheckMs,
    isReady = defaultIsReady,
  }) {
    super();
    this.robots = new Map(robots.map((r) => [r.id, r]));
    this.executor = executor;
    this.keepFinished = keepFinished;
    this.maxAttempts = maxAttempts;
    this.retryDelayMs = retryDelayMs;
    this.holdCheckMs = holdCheckMs;
    this.isReady = isReady;

    this.missions = new Map();   // id -> mission (insertion order = creation order)
    this.queues = new Map();     // robotId -> [missionId, ...]
    this.active = new Map();     // robotId -> { id, controller }
    this.held = new Map();       // robotId -> timer, while waiting for the robot to come back
    this.seq = 0;
  }

  /** Queue a "go to (x, y)" mission. Starts immediately if the robot is free and ready. */
  create({ robotId, goal }) {
    if (!this.robots.has(robotId)) throw new MissionError(`Unknown robot "${robotId}"`, 404);

    const now = Date.now();
    const mission = {
      id: `m-${String(++this.seq).padStart(4, "0")}`,
      robotId,
      type: "goto",
      goal: { x: goal.x, y: goal.y },
      state: "queued",
      createdAt: now,
      startedAt: null,
      endedAt: null,
      error: null,
      attempt: 0,
      maxAttempts: this.maxAttempts,
      phase: null,
      history: [{ state: "queued", at: now }],
    };
    this.missions.set(mission.id, mission);
    this.#queue(robotId).push(mission.id);
    this.emit("update", mission);

    this.#startNext(robotId);
    return mission;
  }

  get(id) {
    return this.missions.get(id) ?? null;
  }

  /** Newest first. Optional filters: state, robotId. */
  list({ state, robotId } = {}) {
    return [...this.missions.values()]
      .filter((m) => (!state || m.state === state) && (!robotId || m.robotId === robotId))
      .reverse();
  }

  /** Position in the robot's queue (1 = next up), or null if not queued. */
  queuePosition(mission) {
    if (mission.state !== "queued") return null;
    return this.#queue(mission.robotId).indexOf(mission.id) + 1;
  }

  /** True while the robot's queue is waiting for the robot to come back. */
  isHeld(robotId) {
    return this.held.has(robotId);
  }

  cancel(id) {
    const mission = this.missions.get(id);
    if (!mission) throw new MissionError(`Mission "${id}" not found`, 404);
    if (FINAL_STATES.has(mission.state))
      throw new MissionError(`Mission "${id}" is already ${mission.state}`, 409);

    if (mission.state === "queued") {
      const q = this.#queue(mission.robotId);
      q.splice(q.indexOf(id), 1);
      this.#finish(mission, "cancelled");
    } else {
      // Active or retrying: abort; #run() finishes it as cancelled.
      this.active.get(mission.robotId)?.controller.abort();
    }
    return mission;
  }

  /** The mission currently driving this robot (active or retrying), or null. */
  activeFor(robotId) {
    const a = this.active.get(robotId);
    return a ? this.missions.get(a.id) : null;
  }

  /** Emergency stop: cancel everything queued for this robot, then the active mission. */
  cancelAll(robotId) {
    const ids = [...this.#queue(robotId)];
    const active = this.active.get(robotId);
    for (const id of ids) this.cancel(id);
    if (active) this.cancel(active.id);
    return active ? [active.id, ...ids] : ids;
  }

  /** Stop timers (tests / shutdown). */
  dispose() {
    for (const t of this.held.values()) clearTimeout(t);
    this.held.clear();
    for (const { controller } of this.active.values()) controller.abort();
  }

  #queue(robotId) {
    if (!this.queues.has(robotId)) this.queues.set(robotId, []);
    return this.queues.get(robotId);
  }

  #startNext(robotId) {
    if (this.active.has(robotId)) return;
    const queue = this.#queue(robotId);
    if (!queue.length) {
      this.#release(robotId);
      return;
    }

    // Don't start a mission into a dead connection: hold until the robot is back.
    if (!this.isReady(this.robots.get(robotId))) {
      this.#hold(robotId);
      return;
    }
    this.#release(robotId);

    const mission = this.missions.get(queue.shift());
    const controller = new AbortController();
    this.active.set(robotId, { id: mission.id, controller });
    this.#setState(mission, "active");
    mission.startedAt = mission.history.at(-1).at;
    this.emit("update", mission);

    this.#run(mission, controller);
  }

  #hold(robotId) {
    if (this.held.has(robotId)) return;
    const check = () => {
      this.held.delete(robotId);
      this.#startNext(robotId); // re-holds if the robot still isn't ready
    };
    const timer = setTimeout(check, this.holdCheckMs);
    timer.unref?.();
    this.held.set(robotId, timer);
    this.#announceQueue(robotId); // queued missions now show "on hold"
  }

  #release(robotId) {
    const timer = this.held.get(robotId);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.held.delete(robotId);
    this.#announceQueue(robotId);
  }

  #announceQueue(robotId) {
    for (const id of this.#queue(robotId)) this.emit("update", this.missions.get(id));
  }

  async #run(mission, controller) {
    const robot = this.robots.get(mission.robotId);
    const { signal } = controller;
    const setPhase = (phase) => {
      if (mission.phase === phase || signal.aborted) return;
      mission.phase = phase;
      this.emit("update", mission);
    };

    let outcome = "cancelled";
    let error = null;

    for (let attempt = 1; !signal.aborted; attempt++) {
      mission.attempt = attempt;
      try {
        await this.executor(mission, { robot, signal, setPhase });
        outcome = signal.aborted ? "cancelled" : "succeeded";
        break;
      } catch (e) {
        if (signal.aborted) break;
        error = e?.message ?? String(e);
        if (e?.retryable === false || attempt >= this.maxAttempts) {
          outcome = "failed";
          break;
        }
        // Retry after a growing pause
        mission.phase = null;
        this.#setState(mission, "retrying", error);
        this.emit("update", mission);
        await delay(this.retryDelayMs * 2 ** (attempt - 1), signal);
        if (signal.aborted) break;
        this.#setState(mission, "active");
        this.emit("update", mission);
      }
    }

    mission.phase = null;
    this.active.delete(mission.robotId);
    this.#finish(mission, outcome, outcome === "failed" ? error : null);
    this.#startNext(mission.robotId);
  }

  #finish(mission, state, error = null) {
    this.#setState(mission, state, error);
    mission.endedAt = mission.history.at(-1).at;
    mission.error = error;
    this.emit("update", mission);
    this.#prune();
  }

  #setState(mission, state, error = null) {
    mission.state = state;
    mission.history.push(error ? { state, at: Date.now(), error } : { state, at: Date.now() });
  }

  // Keep memory bounded: drop the oldest finished missions beyond the limit.
  #prune() {
    const finished = [...this.missions.values()].filter((m) => FINAL_STATES.has(m.state));
    for (const m of finished.slice(0, Math.max(0, finished.length - this.keepFinished))) {
      this.missions.delete(m.id);
    }
  }
}

/** JSON shape for the API and Socket.IO. */
export function serializeMission(m, manager) {
  const out = {
    id: m.id,
    robotId: m.robotId,
    type: m.type,
    goal: m.goal,
    state: m.state,
    attempt: m.attempt,
    maxAttempts: m.maxAttempts,
    createdAt: iso(m.createdAt),
    startedAt: iso(m.startedAt),
    endedAt: iso(m.endedAt),
    history: m.history.map((h) => (h.error ? { state: h.state, at: iso(h.at), error: h.error } : { state: h.state, at: iso(h.at) })),
  };
  const position = manager?.queuePosition(m);
  if (position) out.queuePosition = position;
  if (m.state === "queued" && manager?.isHeld(m.robotId)) out.onHold = true;
  if (m.phase) out.phase = m.phase;
  if (m.error) out.error = m.error;
  return out;
}
