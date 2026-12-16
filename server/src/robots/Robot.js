// One robot: turns API-level commands into ROS messages and
// keeps the latest known state from /odom.
//
// States: idle | moving | stale (no odom for 2 s) | disconnected (bridge down)
//         | lost (no odom for 15 s, after having seen it)
//
// SAFETY
// - Watchdog: if the last command sent was a moving one and nothing has
//   refreshed it within ROBOT.watchdogMs, send a stop. Whatever goes wrong in
//   the code driving it, the robot isn't left running on a stale command.
// - Link drop: a manual timed move is cancelled when the bridge disconnects.
// - Reconnect: the first thing sent after the bridge reconnects is a stop,
//   because the robot may still be executing the last command it got.
//
// MAP FRAME
// /odom gives the pose in the robot's own odometry frame, which starts at
// (0, 0) wherever the robot was switched on. `spawn` says where that origin sits
// on the shared map, so every robot's `pose` is in the same map frame. Velocity
// commands are in the robot's own body frame, so they need no conversion.
//
// FAULT TESTING (see src/faults/): stall() makes it ignore drive commands,
// loseOdom() makes it drop incoming /odom, both for a set time.
//
// Events:
//   "odom" ({ pose, velocity, at })  every time a new /odom message is accepted
//   "safety" ({ reason })            when the watchdog or a reconnect sends a stop
import { EventEmitter } from "node:events";
import { ROBOT } from "../config/index.js";
import { TYPES, twist, parseOdometry } from "../ros/messages.js";
import { round, toHeadingDeg, iso } from "../utils/format.js";

export class Robot extends EventEmitter {
  constructor(id, bridge, { namespace = "", spawn = { x: 0, y: 0, yaw: 0 }, colorIndex = 0 } = {}) {
    super();
    this.id = id;
    this.spawn = { x: spawn.x ?? 0, y: spawn.y ?? 0, yaw: spawn.yaw ?? 0 };
    this.colorIndex = colorIndex;
    this.bridge = bridge;
    this.cmdTopic = `${namespace}/cmd_vel`;
    this.odomTopic = `${namespace}/odom`;

    this.pose = null;       // { x, y, yaw } on the shared map
    this.odomPose = null;   // { x, y, yaw } in the robot's own odom frame
    this.velocity = null;   // { linear, angular } as reported by odom
    this.lastOdomAt = null;
    this.activeMove = null; // { linear, angular, endsAt, timer }  (timed /move)
    this.lastCmd = null;    // { linear, angular, at }  (streamed by navigation)
    this.missionId = null;  // set while a mission is driving this robot
    this.lastSent = null;   // { moving, at }: the last /cmd_vel actually published
    this.faults = { stallUntil: 0, odomLossUntil: 0 };

    bridge.advertise(this.cmdTopic, TYPES.twist);
    bridge.subscribe(this.odomTopic, TYPES.odometry, (msg) => {
      if (Date.now() < this.faults.odomLossUntil) return; // simulated sensor/link loss
      const { pose, velocity } = parseOdometry(msg);
      if (![pose.x, pose.y, pose.yaw].every(Number.isFinite)) {
        if (!this.warnedBadOdom) {
          this.warnedBadOdom = true;
          console.warn(`[robot] ${this.id}: ignoring ${this.odomTopic} with a non-finite pose (check the sim's wheel parameters)`);
        }
        return;
      }
      this.odomPose = pose;
      this.pose = this.#toMap(pose);
      this.velocity = velocity;
      this.lastOdomAt = Date.now();
      this.emit("odom", { pose: this.pose, velocity: this.velocity, at: this.lastOdomAt });
    });

    bridge.on?.("disconnected", () => this.#clearMove());
    let connectedBefore = false;
    bridge.on?.("connected", () => {
      const sent = this.#publish(0, 0);
      if (sent && connectedBefore) this.emit("safety", { reason: "reconnected: sent stop" });
      connectedBefore = true;
    });

    this.watchdog = setInterval(() => this.#checkWatchdog(), 100);
    this.watchdog.unref?.();
  }

  /** Drive at (linear, angular) for durationMs, then stop. A new move replaces the old one. */
  move(linear, angular, durationMs) {
    if (!this.bridge.connected) throw new Error("ROS bridge not connected");
    this.#clearMove();

    const send = () => this.#publish(linear, angular);
    send();
    const timer = setInterval(send, 1000 / ROBOT.cmdRateHz);
    const endsAt = Date.now() + durationMs;
    this.activeMove = { linear, angular, endsAt, timer };

    setTimeout(() => {
      if (this.activeMove?.timer === timer) this.stop();
    }, durationMs);

    return { linear, angular, durationMs, endsAt: iso(endsAt) };
  }

  /**
   * Send one velocity command, with no timer. Used by navigation, which calls
   * this every control tick; if it stops calling, the watchdog stops the robot.
   * Returns false if the bridge is down.
   */
  setVelocity(linear, angular) {
    this.#clearMove();
    this.lastCmd = { linear, angular, at: Date.now() };
    return this.#publish(linear, angular);
  }

  stop() {
    this.#clearMove();
    this.lastCmd = null;
    return this.#publish(0, 0);
  }

  // ---------- Fault testing ----------

  /** For durationMs, drive commands are replaced with "stop" (stuck wheels / blocked path). */
  stall(durationMs) {
    this.faults.stallUntil = Date.now() + durationMs;
  }

  /** For durationMs, incoming /odom is dropped (the robot stops reporting its position). */
  loseOdom(durationMs) {
    this.faults.odomLossUntil = Date.now() + durationMs;
  }

  clearFaults() {
    this.faults = { stallUntil: 0, odomLossUntil: 0 };
  }

  activeFaults() {
    const now = Date.now();
    const out = [];
    if (now < this.faults.stallUntil) out.push({ type: "stall", until: iso(this.faults.stallUntil) });
    if (now < this.faults.odomLossUntil) out.push({ type: "odom-loss", until: iso(this.faults.odomLossUntil) });
    return out;
  }

  dispose() {
    clearInterval(this.watchdog);
    this.#clearMove();
  }

  // ---------- Internals ----------

  #toMap({ x, y, yaw }) {
    const { x: sx, y: sy, yaw: syaw } = this.spawn;
    const c = Math.cos(syaw);
    const s = Math.sin(syaw);
    return { x: sx + c * x - s * y, y: sy + s * x + c * y, yaw: yaw + syaw };
  }

  #publish(linear, angular) {
    if (Date.now() < this.faults.stallUntil) linear = angular = 0;
    const ok = this.bridge.publish(this.cmdTopic, twist(linear, angular));
    if (ok) this.lastSent = { moving: Boolean(linear || angular), at: Date.now() };
    return ok;
  }

  #checkWatchdog() {
    if (!this.lastSent?.moving) return;
    if (Date.now() - this.lastSent.at <= ROBOT.watchdogMs) return;
    this.lastCmd = null;
    if (this.#publish(0, 0)) this.emit("safety", { reason: "watchdog: commands stopped, sent stop" });
  }

  #clearMove() {
    if (this.activeMove) clearInterval(this.activeMove.timer);
    this.activeMove = null;
  }

  /** True if odom is arriving and the bridge is up. */
  get healthy() {
    return this.bridge.connected && !!this.lastOdomAt && Date.now() - this.lastOdomAt <= ROBOT.staleMs;
  }

  /** Seen before, but no position for ROBOT.lostMs. */
  get lost() {
    return !!this.lastOdomAt && Date.now() - this.lastOdomAt > ROBOT.lostMs;
  }

  get state() {
    if (this.lost) return "lost";
    if (!this.bridge.connected) return "disconnected";
    if (!this.healthy) return "stale";
    const streaming = this.lastCmd && Date.now() - this.lastCmd.at < 500 && (this.lastCmd.linear || this.lastCmd.angular);
    return this.activeMove || streaming ? "moving" : "idle";
  }

  status() {
    const out = {
      id: this.id,
      colorIndex: this.colorIndex,
      state: this.state,
      connected: this.bridge.connected,
      pose: this.pose && {
        x: round(this.pose.x),
        y: round(this.pose.y),
        heading: round(toHeadingDeg(this.pose.yaw), 1),
      },
      velocity: this.velocity && {
        linear: round(this.velocity.linear),
        angular: round(this.velocity.angular),
      },
      lastUpdate: iso(this.lastOdomAt),
    };

    if (this.missionId) out.mission = this.missionId;
    if (this.activeMove) {
      out.command = {
        linear: this.activeMove.linear,
        angular: this.activeMove.angular,
        remainingMs: Math.max(0, this.activeMove.endsAt - Date.now()),
      };
    }
    const faults = this.activeFaults();
    if (faults.length) out.faults = faults;
    return out;
  }
}
