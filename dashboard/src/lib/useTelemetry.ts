// Rolling telemetry for one robot: loads the last WINDOW_MS from the server's
// history, then polls for new samples every second.
import { useEffect, useRef, useState } from "react";
import { api } from "./api";

export const WINDOW_MS = 120_000;

export interface Sample {
  t: number; // ms epoch
  x: number;
  y: number;
  linear: number;
}

export function useTelemetry(robotId: string | undefined): Sample[] {
  const [samples, setSamples] = useState<Sample[]>([]);
  const lastT = useRef(0);

  useEffect(() => {
    if (!robotId) return;
    let stopped = false;
    lastT.current = Date.now() - WINDOW_MS;
    setSamples([]);

    async function poll() {
      try {
        const fresh = await api.telemetry(robotId!, lastT.current);
        if (stopped || !fresh.length) return;
        const mapped = fresh.map((s) => ({ t: Date.parse(s.t), x: s.x, y: s.y, linear: s.linear }));
        lastT.current = mapped[mapped.length - 1].t;
        const cutoff = Date.now() - WINDOW_MS;
        setSamples((prev) => [...prev, ...mapped].filter((s) => s.t >= cutoff));
      } catch {
        /* server offline: try again next tick */
      }
    }

    poll();
    const timer = setInterval(poll, 1000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [robotId]);

  return samples;
}
