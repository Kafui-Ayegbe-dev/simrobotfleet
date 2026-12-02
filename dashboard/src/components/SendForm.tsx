// Send the robot to a point (creates a mission).
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";

const LIMIT = 5;

export function SendForm({ robotId }: { robotId?: string }) {
  const toast = useToasts();
  const [x, setX] = useState("1");
  const [y, setY] = useState("0.5");
  const [busy, setBusy] = useState(false);

  async function send(gx: number, gy: number) {
    if (!robotId) return;
    setBusy(true);
    try {
      const m = await api.sendMission(robotId, gx, gy);
      toast(
        m.state === "queued"
          ? `Queued ${m.id} to (${gx}, ${gy}), number ${m.queuePosition} in line`
          : `Sent ${robotId} to (${gx}, ${gy}) as ${m.id}`
      );
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(Number(x), Number(y));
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
        <button type="submit" className="btn btn--primary" disabled={busy || !robotId}>Send robot</button>
      </form>
      <div className="send__extra">
        <button type="button" className="btn btn--quiet" onClick={() => send(0, 0)} disabled={busy || !robotId}>
          Return to origin
        </button>
        <span className="muted">Goals must be within ±{LIMIT} m. You can also double-click the floor in the 3D view.</span>
      </div>
    </section>
  );
}
