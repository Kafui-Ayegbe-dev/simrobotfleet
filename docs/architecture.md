# Architecture

```
curl / viewer ────HTTP───▶ Node server (:3000) ──WebSocket──▶ rosbridge (:9090) ──ROS 2──▶ turtlebot3_fake_node
   viewer ◀──Socket.IO (10 Hz)──── │ ◀────────────────────────── /odom ◀─────────────────────────┘
```

Two processes:

- **Sim** (Docker, `sim/`): ROS 2 Humble with one `turtlebot3_fake_node` and one `cmd_vel_watchdog` per robot, each in its own namespace (`/tb3_0`, ...), plus rosbridge. RViz is optional. It runs on Apple Silicon, where Gazebo doesn't.
- **Server** (on the host, `server/`): a Node.js backend that speaks the rosbridge JSON protocol, exposes a REST API, pushes live status over Socket.IO and serves the viewer.
- **Dashboard** (`dashboard/`): a React + TypeScript app built with Vite. The server serves the build at `/dashboard/`. It uses the same REST API and Socket.IO events as everything else, and embeds the viewer in a frame (`/viewer/?embed=1`).
- **Viewer** (`viewer/`): a plain Three.js + WebXR page with no build step. three.js is served from the server's `node_modules`. It works as a normal 3D view on desktop and as an immersive view in a headset.

## Server layers

Each layer only depends on the layers below it.

| Layer | Folder | Responsibility |
|---|---|---|
| API | `src/api/` | HTTP routes, request validation, response formatting. No ROS knowledge. |
| Realtime | `src/realtime/` | Socket.IO: broadcasts `robots:status` (an array, ready for a fleet) and mission events to clients. |
| Missions | `src/missions/` | `MissionManager`: per-robot FIFO queue, lifecycle (`queued → active → succeeded/failed/cancelled`), emits `update`. |
| Faults | `src/faults/` | `FaultInjector`: simulated link outages (in `RosBridge`), lost position and stalls (in `Robot`), behind `/faults`. |
| Navigation | `src/navigation/` | Go-to-goal controller, plugged into `MissionManager` as its executor. Streams velocity commands at 10 Hz and decides success or failure. |
| Telemetry | `src/telemetry/` | `TelemetryBuffer`: fixed-size ring buffer of poses per robot, sampled at 5 Hz from the robot's `odom` events. |
| Domain | `src/robots/` | `Robot`: commands, state machine (`idle` / `moving` / `stale` / `disconnected`), latest pose. |
| ROS | `src/ros/` | `RosBridge` WebSocket client (reconnects automatically) and message helpers (`Twist`, `Odometry`). |
| Shared | `src/config/`, `src/utils/` | Settings, hardware limits, formatting helpers. |

`app.js` wires routes into an Express app, and `index.js` is the entry point that connects everything and starts listening. Keeping `app.js` separate lets tests run the full API against the mock bridge without a real server.

## What's left

| Milestone | Lands in |
|---|---|
| 7: Polish and publish | `docs/` (architecture write-up, diagrams), demo video, README |

## Viewer coordinates

ROS uses x forward, y left, z up. three.js uses y up. The viewer maps ROS `(x, y)` to three `(x, 0, -y)`, and ROS yaw to `rotation.y`. See `viewer/js/scene.js`.

## How missions drive the robot

`MissionManager` doesn't know how to move a robot. It hands each active mission to an **executor**:

```js
executor(mission, { robot, signal }) -> Promise
// resolve       -> mission succeeded
// reject(err)   -> mission failed (err.message kept)
// signal abort  -> mission cancelled: stop the robot and return
```

The server passes in `createGoToGoalExecutor()` from `src/navigation/goToGoal.js`. (`MissionManager`'s built-in default just waits until cancelled, which tests use.) A smarter planner later, for example one with obstacle avoidance, would be another executor, and nothing else would need to change.

**Who controls `/cmd_vel`:** while a mission runs, the navigation loop owns the robot. Manual `/move` returns 409, and `/stop` acts as an emergency stop that cancels the robot's missions.

## Dashboard structure

| File | Job |
|---|---|
| `src/lib/useLive.ts` | Socket.IO connection: robot statuses (~10 Hz) and missions (loaded over REST, then kept current from events) |
| `src/lib/useTelemetry.ts` | Loads the last 2 minutes from `/robots/:id/telemetry`, then polls for new samples every second |
| `src/lib/api.ts` | REST calls; errors carry the server's own message |
| `src/components/` | `EStop`, `RobotPanel` (status + drive pad), `SendForm`, `MissionTable`, `TelemetryCharts` / `LineChart` (plain SVG, no chart library) |

"Distance to goal" is worked out in the browser: for each telemetry sample, find the mission that was active at that moment and measure from the robot to its goal.

## Failure handling: who does what

| Problem | Handled by | Response |
|---|---|---|
| Attempt fails (timeout, no progress) | `MissionManager` | `retrying` with backoff, up to `maxAttempts`, each reason kept in history |
| Robot unreachable mid-mission | `goToGoal` | Pause (phase "waiting for robot"), freeze timers, resume. After 15 s: non-retryable failure |
| Robot offline when a mission is due | `MissionManager` | Hold the queue (`onHold`), re-check every 0.5 s, start when ready |
| Commands stop flowing | `Robot` watchdog | Send stop after 0.5 s |
| Link drops during a manual move | `Robot` | Cancel the move. Send stop on reconnect |
| Server or bridge dies completely | `cmd_vel_watchdog` (ROS, in the sim) | Stop the robot after 0.5 s without commands |

Executors can mark an error `retryable = false`; the executor context also gets `setPhase(text)` for progress notes that clients display.

## The fleet

| Piece | Where | Job |
|---|---|---|
| Fleet config | `src/config/index.js` (`fleetConfig`) | ids, namespaces, spawn offsets, colours. `ROBOOPS_ROBOTS` sets the count |
| Map frame | `Robot` | `/odom` pose + spawn offset → `pose` on the shared map. Velocity commands are body-frame, so unchanged |
| Dispatcher | `MissionManager` | Fleet queue for missions without `robotId`. Oldest mission → nearest free, ready robot. Runs on create, on finish, and every 500 ms |
| Coordination | `goToGoal` (`computeCommand`) | Right of way (lower id wins, the other waits), then go around anything on the path, passing on its right. Waiting and going around pause the stuck/timeout clocks, capped at 30 s |
| Fleet stop | `POST /fleet/stop` | `cancelEverything()` and stop every robot |

Why right of way and not "push away from each other": with symmetric rules two robots meeting head-on can push against each other with equal force and freeze. Making exactly one of them wait breaks the symmetry, so the other can always move.
