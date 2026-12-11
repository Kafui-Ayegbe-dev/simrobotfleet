// Thin wrappers around the RoboOps REST API. Every call throws an Error with
// the server's own message, so the UI can show it as-is.
import type { ActiveFault, FaultType, Mission, RobotStatus, TelemetrySample } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body.errors?.join(", ") ?? body.error ?? `${res.status} ${res.statusText}`;
    throw new Error(msg);
  }
  return body as T;
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export const api = {
  robots: () => request<{ robots: RobotStatus[] }>("/robots").then((r) => r.robots),

  missions: () => request<{ missions: Mission[] }>("/missions").then((r) => r.missions),
  /** robotId undefined = let the fleet pick the nearest free robot */
  sendMission: (robotId: string | undefined, x: number, y: number) => post<Mission>("/missions", { robotId, x, y }),
  cancelMission: (id: string) => post<Mission>(`/missions/${id}/cancel`),

  move: (robotId: string, linear: number, angular: number, durationMs: number) =>
    post(`/robots/${robotId}/move`, { linear, angular, durationMs }),
  stop: (robotId: string) => post<{ stopped: boolean; cancelledMissions: string[] }>(`/robots/${robotId}/stop`),
  fleetStop: () => post<{ stopped: string[]; cancelledMissions: string[] }>("/fleet/stop"),

  faults: () => request<{ enabled: boolean; active: ActiveFault[] }>("/faults"),
  injectFault: (type: FaultType, durationMs: number, robotId?: string) =>
    post<ActiveFault>("/faults", { type, durationMs, robotId }),
  clearFaults: () => request<{ active: ActiveFault[] }>("/faults", { method: "DELETE" }),

  telemetry: (robotId: string, sinceMs: number) =>
    request<{ samples: TelemetrySample[] }>(`/robots/${robotId}/telemetry?since=${Math.floor(sinceMs)}`).then(
      (r) => r.samples
    ),
};
