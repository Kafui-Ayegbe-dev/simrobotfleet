// Minimal rosbridge v2 client over WebSocket.
// Handles: advertise, publish, subscribe, and automatic reconnect
// (re-advertising and re-subscribing everything after a drop).
//
// simulateOutage(ms) drops the connection and refuses to reconnect until the
// time is up, to test how the rest of the system copes (see src/faults/).
import { EventEmitter } from "node:events";
import WebSocket from "ws";

export class RosBridge extends EventEmitter {
  constructor(url, { reconnectMs = 2000 } = {}) {
    super();
    this.badTopics = new Set(); // topics already warned about (unreadable messages)
    this.url = url;
    this.reconnectMs = reconnectMs;
    this.ws = null;
    this.connected = false;
    this.advertised = new Map(); // topic -> type
    this.subscriptions = new Map(); // topic -> { type, handlers: Set }
    this.outageUntil = 0;
    this.reconnectTimer = null;
  }

  connect() {
    clearTimeout(this.reconnectTimer);
    const wait = this.outageUntil - Date.now();
    if (wait > 0) {
      this.reconnectTimer = setTimeout(() => this.connect(), wait);
      return;
    }
    this.ws = new WebSocket(this.url);

    this.ws.on("open", () => {
      this.connected = true;
      for (const [topic, type] of this.advertised) this.#send({ op: "advertise", topic, type });
      for (const [topic, { type }] of this.subscriptions) this.#send({ op: "subscribe", topic, type });
      this.emit("connected");
    });

    this.ws.on("message", (raw) => {
      let msg;
      const text = raw.toString();
      try {
        msg = JSON.parse(text);
      } catch {
        // Python's JSON (rosbridge) writes NaN and Infinity, which JSON.parse rejects.
        // Say so once per topic instead of dropping messages silently.
        const topic = /"topic":\s*"([^"]+)"/.exec(text)?.[1] ?? "unknown topic";
        if (!this.badTopics.has(topic)) {
          this.badTopics.add(topic);
          const hint = /\bNaN\b|Infinity/.test(text) ? " (it contains NaN or Infinity: check the robot's parameters)" : "";
          console.warn(`[rosbridge] ignoring an unreadable message on ${topic}${hint}`);
        }
        return;
      }
      if (msg.op === "publish") {
        const sub = this.subscriptions.get(msg.topic);
        if (sub) for (const fn of sub.handlers) fn(msg.msg);
      }
    });

    this.ws.on("close", () => {
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected) this.emit("disconnected");
      const wait = Math.max(this.reconnectMs, this.outageUntil - Date.now());
      this.reconnectTimer = setTimeout(() => this.connect(), wait);
    });

    // 'close' always follows 'error', so reconnect is handled there.
    this.ws.on("error", (err) => this.emit("error", err));
  }

  /** Fault testing: drop the connection now and stay offline for durationMs. */
  simulateOutage(durationMs) {
    this.outageUntil = Date.now() + durationMs;
    this.ws?.terminate();
  }

  /** End a simulated outage early and reconnect straight away. */
  endOutage() {
    if (this.outageUntil <= Date.now()) return;
    this.outageUntil = 0;
    if (!this.connected) this.connect();
  }

  get inOutage() {
    return this.outageUntil > Date.now();
  }

  advertise(topic, type) {
    this.advertised.set(topic, type);
    if (this.connected) this.#send({ op: "advertise", topic, type });
  }

  publish(topic, msg) {
    if (!this.connected) return false;
    this.#send({ op: "publish", topic, msg });
    return true;
  }

  subscribe(topic, type, handler) {
    let sub = this.subscriptions.get(topic);
    if (!sub) {
      sub = { type, handlers: new Set() };
      this.subscriptions.set(topic, sub);
      if (this.connected) this.#send({ op: "subscribe", topic, type });
    }
    sub.handlers.add(handler);
  }

  #send(obj) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }
}
