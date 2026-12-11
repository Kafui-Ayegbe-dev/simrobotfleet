// The fleet emergency stop: halts every robot and cancels every open mission.
import { useState } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";

export function EStop({ disabled }: { disabled: boolean }) {
  const toast = useToasts();
  const [busy, setBusy] = useState(false);

  async function stop() {
    setBusy(true);
    try {
      const r = await api.fleetStop();
      const n = r.cancelledMissions.length;
      toast(`Stopped ${r.stopped.length} robot${r.stopped.length === 1 ? "" : "s"}${n ? ` and cancelled ${n} mission${n > 1 ? "s" : ""}` : ""}`);
    } catch (e) {
      toast(`Couldn't stop the fleet: ${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className="estop"
      onClick={stop}
      disabled={disabled || busy}
      aria-label="Emergency stop: halt every robot and cancel all missions"
      title="Halts every robot and cancels all missions"
    >
      <span className="estop__cap">Stop</span>
    </button>
  );
}
