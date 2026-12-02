// Shapes of the data the RoboOps server sends (REST and Socket.IO).

export type RobotState = "idle" | "moving" | "stale" | "disconnected";

export interface RobotStatus {
  id: string;
  state: RobotState;
  connected: boolean;
  pose: { x: number; y: number; heading: number } | null;
  velocity: { linear: number; angular: number } | null;
  lastUpdate: string | null;
  mission?: string;
  command?: { linear: number; angular: number; remainingMs: number };
}

export type MissionState = "queued" | "active" | "succeeded" | "failed" | "cancelled";

export interface Mission {
  id: string;
  robotId: string;
  type: "goto";
  goal: { x: number; y: number };
  state: MissionState;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  history: { state: MissionState; at: string }[];
  queuePosition?: number;
  error?: string;
}

export interface TelemetrySample {
  t: string;
  x: number;
  y: number;
  heading: number;
  linear: number;
  angular: number;
}

export const isOpen = (m: Mission) => m.state === "queued" || m.state === "active";
