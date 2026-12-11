// Live status of one robot, plus a drive pad for short manual moves.
import { useState } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";
import type { RobotStatus } from "../lib/types";
import { RobotDot } from "./RobotDot";

const STATE_TEXT: Record<RobotStatus["state"], string> = {
  idle: "Idle",
  moving: "Moving",
  stale: "No position data",
  disconnected: "Disconnected",
  lost: "Lost contact",
};

// Short, safe nudges: speed (m/s), turn (rad/s), duration (ms)
const NUDGES = {
  forward: { label: "Forward", linear: 0.2, angular: 0, ms: 1000, icon: "▲" },
  back: { label: "Back", linear: -0.15, angular: 0, ms: 1000, icon: "▼" },
  left: { label: "Turn left", linear: 0, angular: 1.2, ms: 800, icon: "↺" },
  right: { label: "Turn right", linear: 0, angular: -1.2, ms: 800, icon: "↻" },
} as const;

const fmt = (n: number | undefined, d = 2) => (n == null ? "–" : n.toFixed(d));

export function RobotPanel({ robot }: { robot?: RobotStatus }) {
  const toast = useToasts();
  const [sending, setSending] = useState(false);

  if (!robot) {
    return (
      <section className="panel robot">
        <p className="muted">Waiting for the server… Start it with <code>npm start</code> in the server folder.</p>
      </section>
    );
  }

  const onMission = Boolean(robot.mission);
  const canDrive = robot.connected && robot.state !== "stale" && robot.state !== "lost" && !onMission;

  async function stopRobot() {
    try {
      const r = await api.stop(robot!.id);
      const n = r.cancelledMissions.length;
      toast(`Stopped ${robot!.id}${n ? ` and cancelled its ${n} mission${n > 1 ? "s" : ""}` : ""}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function nudge(key: keyof typeof NUDGES) {
    const n = NUDGES[key];
    setSending(true);
    try {
      await api.move(robot!.id, n.linear, n.angular, n.ms);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel robot" aria-labelledby="robot-name">
      <header className="robot__head">
        <h2 id="robot-name" className="robot__name"><RobotDot index={robot.colorIndex} />{robot.id}</h2>
        {robot.state === "idle" && onMission ? (
          <span className="state state--stale">Waiting</span>
        ) : (
          <span className={`state state--${robot.state}`}>{STATE_TEXT[robot.state]}</span>
        )}
      </header>

      <dl className="readout">
        <div><dt>x</dt><dd>{fmt(robot.pose?.x)}<small>m</small></dd></div>
        <div><dt>y</dt><dd>{fmt(robot.pose?.y)}<small>m</small></dd></div>
        <div><dt>Heading</dt><dd>{fmt(robot.pose?.heading, 0)}<small>°</small></dd></div>
        <div><dt>Speed</dt><dd>{fmt(robot.velocity?.linear)}<small>m/s</small></dd></div>
      </dl>

      <p className="robot__mission">
        {onMission ? <>Running mission <strong>{robot.mission}</strong></> : "No mission running"}
      </p>

      <div className="drive">
        <div className="drive__pad" role="group" aria-label="Drive by hand">
          {(Object.keys(NUDGES) as (keyof typeof NUDGES)[]).map((k) => (
            <button
              key={k}
              type="button"
              className={`drive__btn drive__btn--${k}`}
              onClick={() => nudge(k)}
              disabled={!canDrive || sending}
              aria-label={NUDGES[k].label}
              title={NUDGES[k].label}
            >
              {NUDGES[k].icon}
            </button>
          ))}
        </div>
        <p className="drive__note muted">
          {onMission
            ? "Driving by hand is paused while a mission runs."
            : canDrive
              ? "Each press is a short move. The robot stops by itself."
              : "The robot isn't reporting its position, so driving is off."}
        </p>
      </div>
      <button type="button" className="btn btn--small robot__stop" onClick={stopRobot} disabled={!robot.connected}>
        Stop {robot.id}
      </button>
    </section>
  );
}
