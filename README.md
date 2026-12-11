# RoboOps

Robot fleet management with Node.js + ROS 2. It runs a fleet of simulated TurtleBot3s: missions are assigned to the nearest free robot, each robot navigates to its goals by itself while giving way to the others, the system recovers from failures (retries, riding out connection drops, holding work while a robot is offline), and shows everything live in an operator dashboard and a 3D viewer with VR support built in. See [docs/roadmap.md](docs/roadmap.md) for what's next and [docs/architecture.md](docs/architecture.md) for how it fits together.

Runs on Apple Silicon. It uses `turtlebot3_fake_node` (a kinematic sim) because Gazebo doesn't run on ARM64.

## Project structure

```
roboops/
├── docker-compose.yml          # runs the sim container
├── docs/                       # architecture + roadmap
├── dashboard/                  # operator dashboard (React + TypeScript, Vite)
├── viewer/                     # 3D / WebXR viewer (Three.js, served by the server)
├── sim/                        # ROS 2 side (runs in Docker)
│   ├── docker/Dockerfile
│   ├── launch/roboops_sim.launch.py
│   └── scripts/cmd_vel_watchdog.py   # robot-side safety stop (one per robot)
└── server/                     # Node.js backend (runs on your Mac)
    ├── src/
    │   ├── index.js            # entry point
    │   ├── app.js              # Express app wiring
    │   ├── config/             # settings + robot limits
    │   ├── api/                # routes, validators, middleware
    │   ├── robots/             # Robot model and state
    │   ├── ros/                # rosbridge client + message helpers
    │   ├── realtime/           # Socket.IO live status + mission events
    │   ├── missions/           # mission queue and lifecycle
    │   ├── navigation/         # go-to-goal controller that drives missions
    │   ├── faults/             # fault testing: simulate drops, lost position, stalls
    │   ├── telemetry/          # rolling pose history
    │   └── utils/
    ├── test/                   # API tests (use the mock bridge)
    └── tools/                  # mock-rosbridge.js (fake ROS), draw-christmas-tree.js, draw-smiley.js (demos)
```

## Setup (one time)

Requires Docker Desktop and Node 18+.

```bash
docker compose build          # bakes ROS packages into the image
cd server && npm install
cd ../dashboard && npm install && npm run build   # builds the dashboard the server serves
```

Rebuild the dashboard (`npm run build` in `dashboard/`) after pulling changes to it.

## Run

1. Start the container with `docker compose up -d`.
2. **Start the sim**: open http://localhost:6080, open a terminal in that desktop, and run `start-sim`. That launches 3 robots (`start-sim robots:=1` for just one).
3. **Start the server** in a Mac terminal with `cd server && npm start`. Expect `[fleet] tb3_0 (/tb3_0), tb3_1 (/tb3_1), tb3_2 (/tb3_2)` and `[rosbridge] connected`. If you started the sim with a different number of robots, use the same number here: `ROBOOPS_ROBOTS=1 npm start`.
4. **Open the dashboard** at http://localhost:3000/dashboard/. Send a robot to a point, or **double-click the floor** in the 3D view, and the nearest free robot drives itself there. (The viewer on its own is at http://localhost:3000/viewer/.)
5. **Or use the API** from a second Mac terminal tab:

```bash
curl -X POST localhost:3000/missions -H 'Content-Type: application/json' -d '{"x":1,"y":0.5}'                    # nearest free robot
curl -X POST localhost:3000/missions -H 'Content-Type: application/json' -d '{"x":1,"y":0.5,"robotId":"tb3_2"}'   # a specific robot
curl localhost:3000/robots
curl localhost:3000/robots/tb3_0/status

curl -X POST localhost:3000/robots/tb3_0/move \
  -H 'Content-Type: application/json' \
  -d '{"linear":0.2,"angular":0,"durationMs":2000}'     # manual drive: forward ~0.4 m

curl -X POST localhost:3000/robots/tb3_0/stop           # stop one robot (cancels its missions)
curl -X POST localhost:3000/fleet/stop                  # emergency stop: every robot, every mission
```

Stop everything with `docker compose down`.

## The fleet

The sim runs several TurtleBots (3 by default), each in its own namespace: `/tb3_0`, `/tb3_1`, `/tb3_2`.

- **One shared map:** every `turtlebot3_fake_node` starts at (0, 0) of its own odometry frame, so the server places each robot on a shared map with a spawn offset (tb3_0 at (0, 0), tb3_1 at (0, 1.2), tb3_2 at (0, −1.2)). All positions, goals and the viewer use map coordinates.
- **Dispatching:** a mission without `robotId` goes into the fleet queue. The dispatcher gives the oldest waiting mission to the nearest free robot (connected, reporting its position, nothing running or queued). With `robotId`, a mission is pinned to that robot's own queue.
- **Giving way:** robots only react to other robots within 0.6 m in front of them.
  1. **Right of way:** when two robots on missions meet, the lower-ranked one waits (tb3_0 outranks tb3_1, which outranks tb3_2). Shown as "giving way to tb3_1".
  2. **Going around:** a robot with another robot on its path to the goal (one that's waiting, or parked) drives around it, passing on its right. Shown as "going around tb3_2".

  Time spent waiting or going around doesn't count as being stuck. If it goes on for 30 s (say, a parked robot sitting on the goal), the attempt fails as "blocked by tb3_x".
- **Stopping:** the dashboard's red button calls `/fleet/stop`, which halts every robot and cancels every open mission. Each robot also has its own stop.
- **Colours:** each robot has its own colour (trail, name, the line to its goal) in the viewer and dashboard. Names are always shown too.

This is simple local coordination, not a path planner. It works well for a handful of robots in open space, and a real deployment would use a planner such as Nav2 with a costmap.

## Dashboard

http://localhost:3000/dashboard/ is the control panel for operating the robot:

- **Emergency stop** (top right): halts the robot and cancels its active and queued missions
- **Fleet:** every robot with its colour, state and current mission, and how many missions are waiting for a robot. Click one to show it in the panels below
- **Robot panel:** the selected robot's live state, position, heading and speed, the running mission, a drive pad for short manual moves (paused while a mission runs), and a stop button for that robot
- **Send to a point:** enter x and y, and pick "Nearest free robot" or a specific one
- **Missions:** open / finished / all, with the robot doing each one and cancel buttons. Click a mission ID to see its history: when it was assigned and to whom, retries, and any failure reason
- **Last 2 minutes:** speed, and distance to the current goal, from the telemetry history. Hover for exact values
- **3D view:** the viewer, embedded

It follows your system's light or dark mode and works down to phone width.

**Working on the dashboard itself:** run `npm run dev` in `dashboard/` and open http://localhost:5173/dashboard/. It reloads as you edit and passes API calls to the server on :3000, so keep `npm start` running too.

## 3D viewer and VR

Open http://localhost:3000/viewer/ while the server is running. Drag to orbit, right-drag to pan, scroll to zoom, tick **Follow robot** to keep the camera on it, and tick **Hide finished goals** to clear away finished mission flags (handy when the robots are drawing). The server pushes positions about 10 times a second over Socket.IO.

- **Double-click the floor** to send the robot there as a mission.
- **Goal markers** show each mission: white = queued, blue (pulsing) = active, green = succeeded, red = failed, grey = cancelled. A dashed line joins the robot to its current goal.
- **The HUD** lists active and queued missions plus the last few finished ones, and a notification pops up when a mission succeeds or fails.

**Viewing in VR.** Browsers only allow WebXR on `https://` or `localhost`, so a headset on your Wi-Fi needs one of these:

- **Meta Quest over USB (simplest):** enable developer mode, plug in, run `adb reverse tcp:3000 tcp:3000`, then open `http://localhost:3000/viewer/` in the Quest browser and press **Enter VR**.
- **Any headset over Wi-Fi:** create a local certificate and start the server with HTTPS:
  ```bash
  brew install mkcert && mkcert -install
  mkdir -p certs && mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost <your-mac-ip>
  cd server && HTTPS_KEY=../certs/key.pem HTTPS_CERT=../certs/cert.pem npm start
  ```
  Open the `On your network:` URL that the server prints, in the headset browser. You'll need to accept the certificate warning once.
- **No headset?** Install the **Immersive Web Emulator** extension from the Chrome Web Store to try VR mode on your Mac.

In VR, the robot area appears about 1 m in front of you at real scale, with a floating status board to your right.

## API

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/health` | | Server and rosbridge connection |
| GET | `/robots` | | All robots and their status (including `colorIndex`) |
| POST | `/fleet/stop` | | **Fleet emergency stop:** halts every robot and cancels every open mission |
| GET | `/robots/:id/status` | | `state` (`idle` / `moving` / `stale` / `disconnected`), pose (x, y, heading in degrees), velocity, and `mission` while one is running |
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

## Missions

A mission asks a robot to go to a point. The robot **drives itself there**, then the next queued mission starts automatically, until the queue is empty:

```
queued ──▶ active ──▶ succeeded | failed | cancelled
   └──────────────────▶ cancelled
```

```bash
curl -X POST localhost:3000/missions -H 'Content-Type: application/json' -d '{"x":1.5,"y":0.5}'
curl localhost:3000/missions?state=active
curl -X POST localhost:3000/missions/m-0001/cancel
```

**How it navigates:** a go-to-goal controller runs at 10 Hz. It turns on the spot if the goal is well off to the side, otherwise it drives forward while steering toward the goal, slowing as it gets close. It counts as arrived within 5 cm.

An attempt fails (with the reason recorded) if:
- **timed out:** it took far longer than the straight-line drive should
- **no progress:** it didn't get 2 cm closer for 5 seconds
- **lost contact:** the robot was unreachable for 15 seconds

The robot always stops when a mission ends, for whatever reason. There's no obstacle avoidance yet: the simulated world is empty.

## Failure handling and recovery

- **Retries:** a failed attempt goes to `retrying`, waits (1 s, then 2 s), and tries again, up to 3 attempts. Each failure reason is kept in the mission's history. Losing the robot isn't retried: the queue is held instead.
- **Pause, don't fail:** if the robot disconnects or its position is more than 0.5 s old, navigation pauses (`phase: "waiting for robot"`) with its timers frozen, and carries on when it's back.
- **Lost robot:** no position for 15 s means the robot shows as `lost`. It's drawn faded at its last known position, and the dashboard shows an alert.
- **Held queue:** missions only start when their robot is connected and reporting. Until then they wait (`onHold: true`) and start by themselves when it's back.
- **Safety stops:**
  - A watchdog stops the robot if moving commands stop being refreshed for 0.5 s.
  - A manual move is cancelled when the link drops.
  - The first thing sent after reconnecting is a stop.
  - In the sim, `cmd_vel_watchdog` sits between `/cmd_vel` and the robot and stops it after 0.5 s of silence, even if the server or rosbridge dies completely. Turn it off with `start-sim watchdog:=false`.

### Fault testing

Break things on purpose and watch the system recover, from the **Fault testing** panel on the dashboard or with the API:

```bash
curl -X POST localhost:3000/faults -H 'Content-Type: application/json' -d '{"type":"disconnect","durationMs":5000}'
curl -X POST localhost:3000/faults -H 'Content-Type: application/json' -d '{"type":"odom-loss","durationMs":5000}'
curl -X POST localhost:3000/faults -H 'Content-Type: application/json' -d '{"type":"stall","durationMs":8000}'
curl -X DELETE localhost:3000/faults    # end all faults now
```

| Fault | Simulates | What you should see |
|---|---|---|
| `disconnect` | rosbridge link loss | Mission pauses, then finishes. The server sends a stop on reconnect |
| `odom-loss` | the robot stops reporting its position | Robot goes `stale` and fades, mission pauses, then finishes |
| `stall` | stuck wheels or a blocked path | No progress, the attempt fails, and the mission retries and succeeds |

Faults act on the server side of the link, so they work the same with the real sim and the mock. Turn fault testing off with `ROBOOPS_FAULTS=off npm start`.

**Demos** (run from `server/`, then watch the viewer from above with **Hide finished goals** ticked):
- `node tools/draw-christmas-tree.js`: the fleet draws a Christmas tree together. tb3_1 does the left side and trunk, tb3_2 the right side and the star, and tb3_0 a garland, all at once (33 missions, about a minute and a half on the real sim speeds).
- `node tools/draw-smiley.js --missions`: one robot traces a smiley face (48 missions).

Missions and telemetry are kept in memory, so they reset when the server restarts.

## Testing

```bash
cd server
npm test          # automated API tests against the mock bridge (no Docker needed)
cd ../dashboard && npm run typecheck   # TypeScript check for the dashboard
npm run mock      # or run the mock manually, then `npm start` in another tab
```

## Troubleshooting

- **`ECONNREFUSED`**: rosbridge isn't up. Check that `start-sim` is running and that `docker ps` shows port 9090.
- **`stale` state**: the bridge is connected but no `/odom` is arriving, so the fake node isn't running.
- **Some robots stay "No position"**: the server expects more robots than the sim is running. Start both with the same number (`start-sim robots:=3` and `ROBOOPS_ROBOTS=3`).
- **RViz**: it's off by default now that the dashboard has the 3D view. `start-sim rviz:=true` opens it for tb3_0.
- **Positions reset**: the sim was restarted, and each robot is back at its spawn point.
- **Changed anything in `sim/`?** Run `docker compose build && docker compose up -d --force-recreate`.
- **Mission stuck on "on hold"**: its robot isn't connected or reporting its position. Check that `start-sim` is running.
