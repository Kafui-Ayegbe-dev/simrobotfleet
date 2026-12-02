// Live state from the server: robot statuses (~10 Hz) and missions.
// Missions are loaded once over REST (so finished ones show too), then kept
// current from Socket.IO "missions:update" events.
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { api } from "./api";
import type { Mission, RobotStatus } from "./types";

export interface LiveState {
  connected: boolean;
  robots: RobotStatus[];
  missions: Mission[]; // newest first
}

const byNewest = (a: Mission, b: Mission) => (a.id < b.id ? 1 : -1);

export function useLive(): LiveState {
  const [connected, setConnected] = useState(false);
  const [robots, setRobots] = useState<RobotStatus[]>([]);
  const [missions, setMissions] = useState<Map<string, Mission>>(new Map());

  useEffect(() => {
    const socket = io({ transports: ["websocket", "polling"] });
    const upsert = (list: Mission[]) =>
      setMissions((prev) => {
        const next = new Map(prev);
        for (const m of list) next.set(m.id, m);
        return next;
      });

    socket.on("connect", () => {
      setConnected(true);
      api.missions().then(upsert).catch(() => {});
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("robots:status", (list: RobotStatus[]) => setRobots(list));
    socket.on("missions:snapshot", (list: Mission[]) => upsert(list));
    socket.on("missions:update", (m: Mission) => upsert([m]));

    return () => {
      socket.close();
    };
  }, []);

  return { connected, robots, missions: [...missions.values()].sort(byNewest) };
}
