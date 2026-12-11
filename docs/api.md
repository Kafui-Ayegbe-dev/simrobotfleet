# API reference

The server listens on http://localhost:3000. Request and response bodies are JSON. Errors come back as `{ "error": "..." }` or, for validation, `{ "errors": ["..."] }`, with a matching HTTP status.

## Endpoints

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/health` | | Server and rosbridge connection |
| GET | `/robots` | | All robots and their status (including `colorIndex`) |
| POST | `/fleet/stop` | | **Fleet emergency stop:** halts every robot and cancels every open mission |
| GET | `/robots/:id/status` | | `state` (`idle` / `moving` / `stale` / `disconnected` / `lost`), pose (x, y, heading in degrees), velocity, and `mission` while one is running |
| POST | `/robots/:id/move` | `{linear, angular, durationMs}` | Manual drive. Limits: ±0.22 m/s, ±2.84 rad/s, ≤10 s. Auto-stops at the end. **409 while a mission is running** |
| POST | `/robots/:id/stop` | | **Emergency stop:** halts the robot and cancels its active and queued missions |
| GET | `/robots/:id/telemetry` | | Recent pose history, oldest first. `?since=` (ISO or ms) and `?limit=` (1–3000). Sampled at 5 Hz, last 10 min kept |
| | `/robot/...` | | Same as `/robots/tb3_0/...`, kept so older commands still work |
| POST | `/missions` | `{x, y, robotId?}` | Go-to-goal mission. Goal within ±5 m. Without `robotId`, the nearest free robot takes it (`assignment: "auto"`), or it waits in the fleet queue. With `robotId`, it's pinned to that robot's queue |
| GET | `/missions` | | All missions, newest first. Filters: `?state=` and `?robotId=` |
| GET | `/missions/:id` | | One mission, with its state history (and `queuePosition` if queued) |
| POST | `/missions/:id/cancel` | | Cancel a queued or active mission. 409 if it's already finished |
| GET | `/faults` | | `{ enabled, types, active }` |
| POST | `/faults` | `{type, durationMs, robotId?}` | Inject a fault: `disconnect`, `odom-loss` or `stall`, for 0.5–30 s |
| DELETE | `/faults` | | End all faults now |
| GET | `/dashboard/` | | Operator dashboard (after `npm run build` in `dashboard/`) |
| GET | `/viewer/` | | 3D / VR viewer. `?embed=1` hides its own HUD (used by the dashboard) |
| WS | `/socket.io` | | `robots:status` (array, ~10 Hz), `missions:snapshot` (on connect), `missions:update` (on every change) |

## Live events (Socket.IO)

Connect to the server with any Socket.IO client (v4):

| Event | Payload | When |
|---|---|---|
| `robots:status` | `[status, ...]`, one per robot, same shape as `GET /robots/:id/status` | About 10 times a second, and once on connect |
| `missions:snapshot` | `[mission, ...]`, every open mission (queued, active, retrying) | Once on connect |
| `missions:update` | `mission` | Whenever a mission is created, assigned, changes state or reports a new phase |

## A mission

```json
{
  "id": "m-0004",
  "robotId": "tb3_1",
  "assignment": "auto",
  "type": "goto",
  "goal": { "x": 1.2, "y": 0.4 },
  "state": "active",
  "attempt": 1,
  "maxAttempts": 3,
  "phase": "giving way to tb3_0",
  "createdAt": "2026-12-11T14:02:11.004Z",
  "startedAt": "2026-12-11T14:02:11.005Z",
  "endedAt": null,
  "history": [
    { "state": "queued", "at": "2026-12-11T14:02:11.004Z" },
    { "state": "assigned", "at": "2026-12-11T14:02:11.005Z", "robotId": "tb3_1" },
    { "state": "active", "at": "2026-12-11T14:02:11.005Z" }
  ]
}
```

- `robotId` is `null` while the mission waits in the fleet queue.
- `assignment` is `auto` (the dispatcher picked the robot) or `pinned` (sent with `robotId`).
- `phase` is present only while there's something to say: `waiting for robot`, `giving way to …`, `going around …`.
- `queuePosition` (1 = next) appears while queued, and `onHold: true` while its robot (or, for fleet missions, every robot) is offline.
- `error` appears on failed missions. Each `retrying` history entry also carries the `error` for that attempt.

## Examples

```bash
curl -X POST localhost:3000/missions -H 'Content-Type: application/json' -d '{"x":1,"y":0.5}'                    # nearest free robot
curl -X POST localhost:3000/missions -H 'Content-Type: application/json' -d '{"x":1,"y":0.5,"robotId":"tb3_2"}'   # a specific robot
curl localhost:3000/missions?state=active
curl -X POST localhost:3000/missions/m-0001/cancel

curl localhost:3000/robots
curl -X POST localhost:3000/robots/tb3_0/move -H 'Content-Type: application/json' -d '{"linear":0.2,"angular":0,"durationMs":2000}'
curl -X POST localhost:3000/robots/tb3_0/stop     # one robot
curl -X POST localhost:3000/fleet/stop            # every robot

curl -X POST localhost:3000/faults -H 'Content-Type: application/json' -d '{"type":"stall","durationMs":8000,"robotId":"tb3_1"}'
curl -X DELETE localhost:3000/faults
```
