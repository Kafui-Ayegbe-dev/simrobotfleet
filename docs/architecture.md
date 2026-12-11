# Architecture

RoboOps is a fleet management system for robots: it takes missions ("go to this point"), decides which robot does each one, drives the robots there over ROS 2, keeps them out of each other's way, recovers when things go wrong, and shows all of it live. This document explains how it's built and why.

## The big picture

```mermaid
flowchart TB
  subgraph Clients["Browser"]
    direction LR
    D["Dashboard<br/>React + TypeScript"] -. embeds .-> V["3D viewer<br/>Three.js + WebXR"]
  end

  subgraph Server["Node.js server, port 3000"]
    direction LR
    API["REST API"] --> MM["MissionManager<br/>queues, dispatcher, retries"]
    MM --> NAV["Navigation<br/>go-to-goal + coordination, 10 Hz"]
    NAV --> R["Robot objects<br/>map frame, safety watchdog"]
    R --> RB["RosBridge client"]
    RT["Socket.IO<br/>live updates"]
  end

  subgraph Sim["Docker: ROS 2 Humble"]
    direction LR
    BR["rosbridge<br/>port 9090"] -- "/tb3_i/cmd_vel" --> W["cmd_vel_watchdog<br/>per robot"]
    W -- "/tb3_i/cmd_vel_safe" --> F["turtlebot3_fake_node<br/>per robot"]
    F -- "/tb3_i/odom" --> BR
  end

  Clients -- "HTTP commands" --> API
  RT -- "robot status, mission events" --> Clients
  RB <-- "JSON over WebSocket" --> BR
```

Three processes:

- **Sim** (`sim/`, Docker): ROS 2 Humble running one `turtlebot3_fake_node` and one `cmd_vel_watchdog` per robot, each in its own namespace (`/tb3_0`, `/tb3_1`, ...), plus rosbridge. `turtlebot3_fake_node` is a kinematic simulator: it integrates velocity commands into a pose and publishes odometry, with no physics. It was chosen because Gazebo doesn't run on Apple Silicon.
- **Server** (`server/`, Node.js on the host): speaks the rosbridge JSON protocol over a WebSocket, so it needs no ROS installation. It owns all the fleet logic, exposes a REST API, and pushes live state over Socket.IO.
- **Clients:** the **dashboard** (`dashboard/`, React + TypeScript, built with Vite and served by the server) for operating the fleet, and the **viewer** (`viewer/`, plain Three.js with no build step) for watching it in 3D, on a screen or a WebXR headset. The dashboard embeds the viewer.

## Server layers

Each layer only depends on the layers below it.

| Layer | Folder | Job |
|---|---|---|
| API | `src/api/` | HTTP routes, request validation, JSON responses. Knows nothing about ROS. |
| Realtime | `src/realtime/` | Socket.IO: robot statuses at 10 Hz, mission events as they happen. |
| Missions | `src/missions/` | `MissionManager`: per-robot queues, the fleet queue and dispatcher, lifecycle, retries, holding work while a robot is offline. |
| Navigation | `src/navigation/` | The go-to-goal controller and robot-to-robot coordination. Decides success or failure of each attempt. |
| Faults | `src/faults/` | Fault injection for testing recovery: link outages, lost position, stalled wheels. |
| Telemetry | `src/telemetry/` | Fixed-size ring buffer of poses per robot, 5 Hz, last 10 minutes. |
| Domain | `src/robots/` | `Robot`: map-frame pose, state (`idle` / `moving` / `stale` / `disconnected` / `lost`), commands, safety watchdog. |
| ROS | `src/ros/` | `RosBridge` WebSocket client with automatic reconnect; message helpers. |
| Shared | `src/config/`, `src/utils/` | All tunable numbers in one file; formatting helpers. |

`app.js` builds the Express app and `index.js` wires everything together and starts listening. Keeping them separate lets the tests run the whole stack against a mock rosbridge.

## A mission, end to end

```mermaid
sequenceDiagram
  actor Op as Operator
  participant Dash as Dashboard
  participant MM as MissionManager
  participant Nav as Navigation
  participant Robot as Robot (tb3_1)
  participant ROS as rosbridge + fake node

  Op->>Dash: double-click the floor at (1.2, 0.4)
  Dash->>MM: POST /missions {x, y}
  MM->>MM: fleet queue, then nearest free robot is tb3_1
  MM-->>Dash: missions:update (assigned, active)
  MM->>Nav: run mission on tb3_1
  loop every 100 ms
    ROS-->>Robot: /tb3_1/odom
    Robot->>Nav: pose on the shared map
    Nav->>Nav: steer to goal, give way to others
    Nav->>Robot: velocity command
    Robot->>ROS: /tb3_1/cmd_vel
  end
  Nav-->>MM: within 5 cm of the goal
  MM-->>Dash: missions:update (succeeded)
  MM->>MM: give tb3_1 its next mission
```

## Mission lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> active: robot free and ready
  queued --> cancelled
  active --> succeeded: reached the goal
  active --> retrying: attempt failed
  retrying --> active: after 1 s, 2 s, ...
  retrying --> cancelled
  active --> failed: out of attempts, or robot lost
  active --> cancelled
  succeeded --> [*]
  failed --> [*]
  cancelled --> [*]
```

While `active`, a mission can also carry a **phase**, a progress note the clients show: "waiting for robot" (paused during an outage), "giving way to tb3_0", or "going around tb3_2".

A mission without `robotId` waits in the **fleet queue** until the dispatcher assigns it: the oldest waiting mission goes to the nearest robot that is free (nothing running or queued) and ready (connected and reporting its position). The dispatcher runs when a mission is created, when one finishes, and every 500 ms.

## Navigation and coordination

Every 100 ms the controller decides what one robot should do:

```mermaid
flowchart TD
  A["Fresh pose? (under 0.5 s old)"] -- no --> P["Pause: 'waiting for robot'<br/>freeze timers. Fail after 15 s"]
  A -- yes --> G{"Within 5 cm of the goal?"}
  G -- yes --> S["Stop. Mission succeeded"]
  G -- no --> W{"A higher-ranked robot on a mission<br/>within 0.6 m in front?"}
  W -- yes --> Y["Wait: 'giving way to tb3_0'"]
  W -- no --> B{"Another robot within 0.35 m<br/>of the straight line to the goal?"}
  B -- yes --> R["Go around it, passing on its right:<br/>'going around tb3_2'"]
  B -- no --> D["Turn toward the goal and drive,<br/>slowing as it gets close"]
```

Waiting and going around don't count against the attempt's timeout or its "no progress" check, but they're capped at 30 s per attempt, so a robot parked on the goal produces a clear failure ("blocked by tb3_1") rather than circling forever.

## Coordinate frames

- **Odom frame:** each `turtlebot3_fake_node` reports its pose relative to where it started, so every robot thinks it starts at (0, 0).
- **Map frame:** the server places each robot on one shared map using a spawn offset per robot (`fleetConfig` in `src/config/index.js`). Everything the server and clients use (poses, goals, the 3D view) is in map coordinates.
- **Body frame:** velocity commands are relative to the robot itself, so they need no conversion.
- **Viewer:** ROS uses x forward, y left, z up; three.js uses y up. The viewer maps ROS `(x, y)` to three.js `(x, 0, −y)` and ROS yaw to `rotation.y` (`viewer/js/scene.js`).

## Design decisions

**Node.js talks to ROS through rosbridge.** The backend speaks rosbridge's JSON protocol over a WebSocket instead of being a ROS node. The fleet logic is ordinary JavaScript that can be tested without ROS, and the ROS side stays small and standard. The cost is an extra hop and JSON encoding, which is fine at 10 Hz for a handful of robots.

**The mission system doesn't know how to drive.** `MissionManager` hands each mission to an *executor*: `executor(mission, { robot, others, signal, setPhase }) -> Promise`. Resolving means success, rejecting means the attempt failed (with `err.retryable = false` to skip retries), and the abort signal means cancel. The go-to-goal controller is one executor. Swapping in a real planner later (Nav2, say) means writing another executor, with no change to queues, retries, dispatching or the API.

**Pause instead of fail.** A dropped connection or a stale position isn't the robot's fault, so navigation pauses with its clocks frozen and carries on when the data comes back. It doesn't burn retries. Only a robot that stays gone for 15 s fails the mission, and that failure isn't retried: the robot is lost, so its queue is held until it returns.

**Right of way instead of pushing apart.** The first version of coordination made robots steer away from each other in proportion to how close they were. Two robots meeting head-on pushed against each other with equal force and froze 0.29 m apart, retrying forever. The fix copies road traffic: when two robots on missions meet, the lower-ranked one waits and the other goes around it. Exactly one of them moves, so they can't deadlock. Stress tests of 90 random missions across three robots all completed, with robots never closer than 0.31 m centre to centre (a TurtleBot3 Burger is about 0.18 m wide).

**Safety in layers.** Each layer assumes the one above it might fail:
1. The navigation loop stops the robot whenever a mission ends, however it ends.
2. A server-side watchdog stops a robot whose moving command hasn't been refreshed for 0.5 s.
3. A manual timed move is cancelled when the link drops, and the first thing sent after reconnecting is a stop. The fake node, like many robot drivers, otherwise keeps executing its last command.
4. A ROS node between `/cmd_vel` and each robot stops it after 0.5 s of silence, which covers the server or rosbridge dying outright.

**Faults are injected on the server side of the link.** Dropping the connection, dropping position updates and stalling the wheels all happen in `RosBridge` and `Robot`, so they behave the same against the real sim and the mock. That made it possible to test every recovery path automatically.

**A mock for the tests.** `tools/mock-rosbridge.js` speaks the rosbridge protocol and simulates any number of robots with the same kinematics as the fake node. The 70 automated tests run the whole server against it in about a minute, with no Docker or ROS needed.

## Limitations

This is a portfolio project built to show the architecture, and it says so:

- **No path planning or obstacles:** the world is empty, and robots go in straight lines with simple local rules for avoiding each other. A real deployment would use Nav2 with a map and costmap, behind the same executor interface.
- **Kinematic simulation:** no physics, so no wheel slip, inertia or collisions.
- **In-memory state:** missions and telemetry reset when the server restarts.
- **No authentication:** anyone who can reach the server can command the robots.
- **Static priority:** right of way goes by robot id, which is simple and deadlock-free but not fair under heavy contention.
- **VR untested on a headset:** the viewer has WebXR support built in, but it has only been checked in a desktop browser.

## The dashboard

| File | Job |
|---|---|
| `src/lib/useLive.ts` | Socket.IO: robot statuses (~10 Hz) and missions (loaded over REST, then kept current from events) |
| `src/lib/useTelemetry.ts` | Loads the last 2 minutes from `/robots/:id/telemetry`, then polls every second |
| `src/lib/api.ts` | REST calls. Errors carry the server's own message |
| `src/components/` | `EStop` (fleet stop), `FleetStrip`, `RobotPanel`, `SendForm`, `MissionTable`, `FaultPanel`, `TelemetryCharts` / `LineChart` (plain SVG, no chart library) |

"Distance to goal" is worked out in the browser: for each telemetry sample, find the mission that was active at that moment and measure from the robot to its goal.

## Testing

| Suite | What it covers |
|---|---|
| `mission-manager`, `recovery`, `fleet` | Queues, lifecycle, retries and backoff, held queues, the dispatcher, coordination rules. No ROS, no HTTP |
| `navigation` | The controller: steering, slowing, arriving, failing on no progress or lost contact, stopping on cancel |
| `robot-api`, `missions-telemetry-api`, `autonomous-missions`, `viewer-realtime` | The whole server over HTTP and Socket.IO against the mock robot |
| `faults-e2e` | Each injected fault, and the recovery it should trigger |
| `fleet-e2e` | Three robots: spawn offsets, dispatching, a head-on meeting without collision, fleet stop, a blocked goal |

Run them with `npm test` in `server/`. GitHub Actions runs them, plus the dashboard's type check and build, on every push.
