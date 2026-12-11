// Fault testing: break things on purpose for a few seconds and watch the
// robot recover. Hidden if the server has it turned off (ROBOOPS_FAULTS=off).
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";
import type { ActiveFault, FaultType } from "../lib/types";

const FAULTS: { type: FaultType; label: string; ms: number; explains: string }[] = [
  {
    type: "disconnect",
    label: "Drop the connection",
    ms: 5000,
    explains: "Affects every robot. Missions pause, then carry on, and the server sends a stop on reconnect.",
  },
  {
    type: "odom-loss",
    label: "Lose position",
    ms: 5000,
    explains: "The selected robot stops reporting where it is, so its navigation pauses rather than driving blind.",
  },
  {
    type: "stall",
    label: "Stall the robot",
    ms: 8000,
    explains: "The selected robot's wheels stop responding. Its mission sees no progress, fails the attempt and retries.",
  },
];

const NAME: Record<FaultType, string> = { disconnect: "Connection dropped", "odom-loss": "Position lost", stall: "Robot stalled" };

export function FaultPanel({ robotId }: { robotId?: string }) {
  const toast = useToasts();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [active, setActive] = useState<ActiveFault[]>([]);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let stopped = false;
    const poll = () =>
      api.faults()
        .then((r) => { if (!stopped) { setEnabled(r.enabled); setActive(r.active); } })
        .catch(() => {});
    poll();
    const t = setInterval(() => { poll(); setNow(Date.now()); }, 1000);
    return () => { stopped = true; clearInterval(t); };
  }, []);

  if (!enabled) return null;

  async function inject(type: FaultType, ms: number) {
    try {
      await api.injectFault(type, ms, robotId);
      toast(`${NAME[type]} for ${ms / 1000} s`);
      setActive((await api.faults()).active);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function clear() {
    try {
      setActive((await api.clearFaults()).active);
      toast("Ended all faults");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <section className="panel faults" aria-labelledby="faults-title">
      <header className="faults__head">
        <h2 id="faults-title" className="panel__title">Fault testing</h2>
        {active.length > 0 && (
          <button type="button" className="btn btn--small" onClick={clear}>End now</button>
        )}
      </header>
      <p className="muted faults__intro">Break something for a few seconds and watch the robot recover.</p>
      <ul className="faults__list">
        {FAULTS.map((f) => {
          const on = active.find((a) => a.type === f.type);
          const left = on ? Math.max(0, Math.ceil((Date.parse(on.until) - now) / 1000)) : 0;
          return (
            <li key={f.type} className="faults__item">
              <button
                type="button"
                className={`btn ${on ? "btn--fault-on" : "btn--quiet"}`}
                onClick={() => inject(f.type, f.ms)}
                disabled={Boolean(on) || !robotId}
              >
                {on ? `${NAME[f.type]} · ${left} s` : `${f.label} (${f.ms / 1000} s)`}
              </button>
              <span className="muted">{f.explains}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
