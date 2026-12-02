import { useState } from "react";
import { useLive } from "./lib/useLive";
import { EStop } from "./components/EStop";
import { RobotPanel } from "./components/RobotPanel";
import { SendForm } from "./components/SendForm";
import { MissionTable } from "./components/MissionTable";
import { TelemetryCharts } from "./components/TelemetryCharts";

export function App() {
  const { connected, robots, missions } = useLive();
  const [selectedId, setSelectedId] = useState<string>();
  const robot = robots.find((r) => r.id === selectedId) ?? robots[0];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1 className="brand__name">RoboOps</h1>
          <span className={`link link--${connected ? "up" : "down"}`}>
            {connected ? "Connected to server" : "Server offline"}
          </span>
        </div>

        {robots.length > 1 && (
          <label className="picker">
            <span className="sr-only">Robot</span>
            <select value={robot?.id} onChange={(e) => setSelectedId(e.target.value)}>
              {robots.map((r) => <option key={r.id} value={r.id}>{r.id}</option>)}
            </select>
          </label>
        )}

        <EStop robotId={robot?.id} disabled={!connected} />
      </header>

      <main className="layout">
        <section className="viewer" aria-label="3D view">
          <iframe src="/viewer/?embed=1" title="3D view of the robot" />
        </section>

        <div className="side">
          <RobotPanel robot={robot} />
          <SendForm robotId={robot?.id} />
        </div>

        <MissionTable missions={missions} />

        <section className="panel telemetry" aria-labelledby="telemetry-title">
          <h2 id="telemetry-title" className="panel__title">Last 2 minutes</h2>
          <TelemetryCharts robotId={robot?.id} missions={missions} />
        </section>
      </main>
    </div>
  );
}
