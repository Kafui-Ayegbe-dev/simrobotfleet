// All missions with filters, cancel buttons and an expandable history.
import { Fragment, useState } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";
import { isOpen, type Mission, type RobotStatus } from "../lib/types";
import { RobotDot } from "./RobotDot";

type Filter = "open" | "finished" | "all";

const STATE_TEXT: Record<Mission["state"] | "assigned", string> = {
  assigned: "Assigned",
  queued: "Queued",
  active: "Active",
  retrying: "Retrying",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
};

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "–");

function duration(m: Mission) {
  if (!m.startedAt) return "–";
  const end = m.endedAt ? Date.parse(m.endedAt) : Date.now();
  return `${((end - Date.parse(m.startedAt)) / 1000).toFixed(1)} s`;
}

export function MissionTable({ missions, robots }: { missions: Mission[]; robots: RobotStatus[] }) {
  const colorOf = (id: string) => robots.find((r) => r.id === id)?.colorIndex;
  const toast = useToasts();
  const [filter, setFilter] = useState<Filter>("open");
  const [expanded, setExpanded] = useState<string | null>(null);

  const open = missions.filter(isOpen);
  const finished = missions.filter((m) => !isOpen(m));
  const rows = filter === "open" ? open.slice().reverse() : filter === "finished" ? finished : missions;

  async function cancel(m: Mission) {
    try {
      await api.cancelMission(m.id);
      toast(`Cancelled ${m.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  const tabs: { key: Filter; label: string; count: number }[] = [
    { key: "open", label: "Open", count: open.length },
    { key: "finished", label: "Finished", count: finished.length },
    { key: "all", label: "All", count: missions.length },
  ];

  return (
    <section className="panel missions" aria-labelledby="missions-title">
      <header className="missions__head">
        <h2 id="missions-title" className="panel__title">Missions</h2>
        <div className="tabs" role="tablist" aria-label="Filter missions">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={filter === t.key}
              className="tabs__tab"
              onClick={() => setFilter(t.key)}
            >
              {t.label} <span className="tabs__count">{t.count}</span>
            </button>
          ))}
        </div>
      </header>

      {rows.length === 0 ? (
        <p className="muted missions__empty">
          {filter === "open"
            ? "Nothing queued. Send the robot to a point, or double-click the floor in the 3D view."
            : "No finished missions yet."}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Mission</th>
                <th scope="col">Goal (x, y)</th>
                <th scope="col">Robot</th>
                <th scope="col">Status</th>
                <th scope="col">Started</th>
                <th scope="col">Took</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <Fragment key={m.id}>
                  <tr className={`row row--${m.state}`}>
                    <td>
                      <button
                        type="button"
                        className="row__toggle"
                        aria-expanded={expanded === m.id}
                        onClick={() => setExpanded(expanded === m.id ? null : m.id)}
                      >
                        {m.id}
                      </button>
                    </td>
                    <td className="num">{m.goal.x.toFixed(2)}, {m.goal.y.toFixed(2)}</td>
                    <td>
                      {m.robotId ? (
                        <span className="robot-cell">
                          <RobotDot index={colorOf(m.robotId)} />
                          {m.robotId}
                          {m.assignment === "auto" && <span className="muted robot-cell__how"> auto</span>}
                        </span>
                      ) : (
                        <span className="muted">Waiting for a robot</span>
                      )}
                    </td>
                    <td>
                      <span className={`badge badge--${m.onHold ? "hold" : m.state}`}>
                        {m.onHold ? "On hold" : STATE_TEXT[m.state]}
                        {m.state === "queued" && m.queuePosition ? ` · #${m.queuePosition}` : ""}
                      </span>
                      {m.phase && <span className="row__note">{m.phase}</span>}
                      {!m.phase && m.attempt > 1 && (
                        <span className="row__note">attempt {m.attempt} of {m.maxAttempts}</span>
                      )}
                    </td>
                    <td className="num">{time(m.startedAt)}</td>
                    <td className="num">{duration(m)}</td>
                    <td className="actions">
                      {isOpen(m) && (
                        <button type="button" className="btn btn--small" onClick={() => cancel(m)}>
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                  {expanded === m.id && (
                    <tr className="row__detail">
                      <td colSpan={7}>
                        {m.error && <p className="row__error">Failed: {m.error}</p>}
                        {m.onHold && <p className="muted row__hold">Waiting for {m.robotId} to come back online.</p>}
                        <ol className="history">
                          {m.history.map((h, i) => (
                            <li key={i}>
                              <span className={`badge badge--${h.state}`}>
                                {h.state === "assigned" ? `Assigned to ${h.robotId}` : STATE_TEXT[h.state]}
                              </span>
                              <span className="num">{time(h.at)}</span>
                              {h.error && h.state === "retrying" && <span className="history__why">{h.error}</span>}
                            </li>
                          ))}
                        </ol>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
