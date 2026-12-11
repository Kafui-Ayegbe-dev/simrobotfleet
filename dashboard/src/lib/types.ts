// Shapes of the data the RoboOps server sends (REST and Socket.IO).

export type RobotState = "idle" | "moving" | "stale" | "disconnected" | "lost";

export type FaultType = "disconnect" | "odom-loss" | "stall";
export interface ActiveFault { type: FaultType; until: string; robotId?: string }

export interface RobotStatus {
  id: string;
  colorIndex: number;
  state: RobotState;
  connected: boolean;
  pose: { x: number; y: number; heading: number } | null;
  velocity: { linear: number; angular: number } | null;
  lastUpdate: string | null;
  mission?: string;
  command?: { linear: number; angular: number; remainingMs: number };
  faults?: ActiveFault[];
}

export type MissionState = "queued" | "active" | "retrying" | "succeeded" | "failed" | "cancelled";

export interface Mission {
  id: string;
  robotId: string | null;        // null while waiting in the fleet queue
  assignment: "auto" | "pinned";
  type: "goto";
  goal: { x: number; y: number };
  state: MissionState;
  attempt: number;
  maxAttempts: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  history: { state: MissionState | "assigned"; at: string; error?: string; robotId?: string }[];
  queuePosition?: number;
  onHold?: boolean;      // queued, waiting for the robot to come back
  phase?: string;        // progress note, e.g. "waiting for robot"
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

export const isOpen = (m: Mission) => m.state === "queued" || m.state === "active" || m.state === "retrying";

/** States where the robot's position can't be trusted right now. */
export const isUnseen = (s: RobotState) => s === "stale" || s === "disconnected" || s === "lost";
