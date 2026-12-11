// One row per robot: pick which robot the panels below show.
import { RobotDot } from "./RobotDot";
import type { Mission, RobotStatus } from "../lib/types";

const STATE_TEXT: Record<RobotStatus["state"], string> = {
  idle: "Idle",
  moving: "Moving",
  stale: "No position",
  disconnected: "Disconnected",
  lost: "Lost",
};

export function FleetStrip({
  robots,
  missions,
  selectedId,
  onSelect,
}: {
  robots: RobotStatus[];
  missions: Mission[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const waiting = missions.filter((m) => m.state === "queued" && !m.robotId).length;
  return (
    <section className="panel fleet" aria-labelledby="fleet-title">
      <header className="fleet__head">
        <h2 id="fleet-title" className="panel__title">Fleet</h2>
        <span className="muted fleet__queue">
          {waiting ? `${waiting} mission${waiting > 1 ? "s" : ""} waiting for a robot` : "No missions waiting"}
        </span>
      </header>
      <ul className="fleet__list">
        {robots.map((r) => {
          const queued = missions.filter((m) => m.robotId === r.id && m.state === "queued").length;
          return (
            <li key={r.id}>
              <button
                type="button"
                className="fleet__robot"
                aria-pressed={r.id === selectedId}
                onClick={() => onSelect(r.id)}
              >
                <RobotDot index={r.colorIndex} />
                <span className="fleet__id">{r.id}</span>
                {r.state === "idle" && r.mission ? (
                  <span className="state state--stale">Waiting</span>
                ) : (
                  <span className={`state state--${r.state}`}>{STATE_TEXT[r.state]}</span>
                )}
                <span className="fleet__job muted">
                  {r.mission ? r.mission : "free"}
                  {queued ? ` +${queued}` : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
