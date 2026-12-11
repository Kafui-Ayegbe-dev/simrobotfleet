// Send a robot to a point (creates a mission). "Any robot" lets the fleet
// dispatcher pick the nearest free one.
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";
import type { RobotStatus } from "../lib/types";

const LIMIT = 5;
const ANY = "";

export function SendForm({ robots, selectedId }: { robots: RobotStatus[]; selectedId?: string }) {
  const toast = useToasts();
  const [x, setX] = useState("1");
  const [y, setY] = useState("0.5");
  const [target, setTarget] = useState(ANY);
  const [busy, setBusy] = useState(false);

  async function send(gx: number, gy: number, robotId?: string) {
    setBusy(true);
    try {
      const m = await api.sendMission(robotId, gx, gy);
      const where = `(${gx}, ${gy})`;
      if (!m.robotId) toast(`${m.id} to ${where} is waiting for a free robot`);
      else if (m.state === "queued") toast(`${m.id} to ${where} queued for ${m.robotId}, number ${m.queuePosition} in line`);
      else toast(`Sent ${m.robotId} to ${where} as ${m.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(Number(x), Number(y), target || undefined);
  }

  return (
    <section className="panel send" aria-labelledby="send-title">
      <h2 id="send-title" className="panel__title">Send to a point</h2>
      <form className="send__form" onSubmit={onSubmit}>
        <label>
          <span>x (m)</span>
          <input type="number" step="0.1" min={-LIMIT} max={LIMIT} value={x} onChange={(e) => setX(e.target.value)} required />
        </label>
        <label>
          <span>y (m)</span>
          <input type="number" step="0.1" min={-LIMIT} max={LIMIT} value={y} onChange={(e) => setY(e.target.value)} required />
        </label>
        <label>
          <span>Robot</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value={ANY}>Nearest free robot</option>
            {robots.map((r) => (
              <option key={r.id} value={r.id}>{r.id}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn btn--primary" disabled={busy || !robots.length}>Send</button>
      </form>
      <div className="send__extra">
        <button
          type="button"
          className="btn btn--quiet"
          onClick={() => selectedId && send(0, 0, selectedId)}
          disabled={busy || !selectedId}
        >
          Send {selectedId ?? "robot"} to origin
        </button>
        <span className="muted">Goals must be within ±{LIMIT} m. Double-clicking the floor in the 3D view sends the nearest free robot.</span>
      </div>
    </section>
  );
}
