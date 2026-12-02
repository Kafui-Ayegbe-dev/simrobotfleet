import { useEffect, useState } from "react";
import { LineChart, type Point } from "./LineChart";
import { useTelemetry, WINDOW_MS } from "../lib/useTelemetry";
import type { Mission } from "../lib/types";

/** Which mission was driving the robot at time t (ms), if any. */
function missionAt(missions: Mission[], t: number) {
  for (const m of missions) {
    if (!m.startedAt) continue;
    const start = Date.parse(m.startedAt);
    const end = m.endedAt ? Date.parse(m.endedAt) : Infinity;
    if (t >= start && t <= end) return m;
  }
  return null;
}

export function TelemetryCharts({ robotId, missions }: { robotId?: string; missions: Mission[] }) {
  const samples = useTelemetry(robotId);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const mine = missions.filter((m) => m.robotId === robotId);
  const speed: Point[] = samples.map((s) => ({ t: s.t, v: Math.abs(s.linear) }));
  const distance: Point[] = samples.map((s) => {
    const m = missionAt(mine, s.t);
    return { t: s.t, v: m ? Math.hypot(m.goal.x - s.x, m.goal.y - s.y) : null };
  });

  return (
    <div className="charts">
      <LineChart
        title="Speed"
        unit="m/s"
        points={speed}
        windowMs={WINDOW_MS}
        now={now}
        minMax={0.25}
        emptyText="No movement in the last 2 minutes."
      />
      <LineChart
        title="Distance to goal"
        unit="m"
        points={distance}
        windowMs={WINDOW_MS}
        now={now}
        minMax={0.5}
        emptyText="Shows while a mission is running."
      />
    </div>
  );
}
