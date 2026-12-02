// The emergency stop: halts the robot and cancels all its missions.
import { useState } from "react";
import { api } from "../lib/api";
import { useToasts } from "../lib/toasts";

export function EStop({ robotId, disabled }: { robotId?: string; disabled: boolean }) {
  const toast = useToasts();
  const [busy, setBusy] = useState(false);

  async function stop() {
    if (!robotId) return;
    setBusy(true);
    try {
      const r = await api.stop(robotId);
      const n = r.cancelledMissions.length;
      toast(n ? `Stopped ${robotId} and cancelled ${n} mission${n > 1 ? "s" : ""}` : `Stopped ${robotId}`);
    } catch (e) {
      toast(`Couldn't stop ${robotId}: ${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className="estop"
      onClick={stop}
      disabled={disabled || busy || !robotId}
      aria-label={`Emergency stop ${robotId ?? ""}: halt the robot and cancel its missions`}
      title="Halts the robot and cancels its active and queued missions"
    >
      <span className="estop__cap">Stop</span>
    </button>
  );
}
