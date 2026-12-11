# RoboOps

[![Tests](https://github.com/Kafui-Ayegbe-dev/simrobotfleet/actions/workflows/ci.yml/badge.svg)](https://github.com/Kafui-Ayegbe-dev/simrobotfleet/actions/workflows/ci.yml)

**A fleet management system for robots, built with Node.js and ROS 2.** Send missions, and RoboOps assigns each one to the nearest free robot, drives the robots there over ROS 2, keeps them from running into each other, recovers when connections drop or robots get stuck, and shows all of it live in a dashboard and a 3D view.

It runs three simulated TurtleBot3 robots, so you can try it on a laptop.

<p align="center">
  <img src="docs/media/fleet-tree.gif" width="380" alt="Three robots drawing a Christmas tree together, seen from above: one draws the left side, one the right side and the star, one the garland">
</p>
<p align="center"><em>Three robots drawing a Christmas tree together: 33 missions, sped up about 6×</em></p>

![The RoboOps dashboard: a 3D view of three robots on their missions, a fleet panel showing each robot's state and job, controls for sending missions, and an emergency stop](docs/media/dashboard.png)

## What it does

- **Dispatching:** a mission sent to the fleet goes to the nearest free robot. Extra missions wait in a queue for whichever robot finishes first. You can also send a specific robot.
- **Autonomous navigation:** each robot drives itself to its goal: it turns toward it, steers as it goes, and slows down to stop within 5 cm.
- **Coordination:** when two robots meet, the lower-ranked one gives way and the other drives around it, so they never deadlock or collide.
- **Recovery:** failed attempts are retried with backoff. Dropped connections pause missions instead of failing them. Work for an offline robot is held until it's back. Every failure is recorded with its reason.
- **Safety:** an emergency stop for the whole fleet, plus watchdogs on both the server and the ROS side that stop a robot whenever commands stop arriving.
- **Fault testing:** drop the connection, cut a robot's position updates or stall its wheels on purpose, and watch the system recover.
- **Live views:** a React + TypeScript dashboard with telemetry charts, and a Three.js 3D view of the fleet. The 3D view has WebXR (VR) support built in, not yet tested on a headset.

## How it works

```mermaid
flowchart LR
  UI["Dashboard + 3D viewer<br/>React, Three.js"] <-- "REST + Socket.IO" --> S["Node.js server<br/>missions, dispatcher, navigation, safety"]
  S <-- "rosbridge (WebSocket)" --> R["ROS 2 Humble in Docker<br/>3 simulated TurtleBot3s"]
```

The Node.js server holds all the fleet logic and talks to ROS 2 through rosbridge, so the logic can be tested without ROS. [docs/architecture.md](docs/architecture.md) covers the design: the mission lifecycle, the navigation and coordination rules, coordinate frames, the layered safety, and the decisions and trade-offs behind them.

**Stack:** Node.js, Express, Socket.IO · ROS 2 Humble, rosbridge, TurtleBot3 · React, TypeScript, Vite · Three.js, WebXR · Docker · Node's built-in test runner, GitHub Actions

## Quick start

You need Docker Desktop and Node.js 18 or newer. It runs on Apple Silicon: the sim uses `turtlebot3_fake_node`, a kinematic simulator, because Gazebo doesn't run on ARM64.

**Set up once:**
```bash
docker compose build                                 # ROS 2 image with the robots and rosbridge
cd server && npm install
cd ../dashboard && npm install && npm run build      # the dashboard the server serves
```

**Run:**
1. `docker compose up -d`, then open http://localhost:6080 (a desktop in your browser), open a terminal there and run `start-sim`. That starts 3 robots.
2. In a Mac terminal: `cd server && npm start`.
3. Open **http://localhost:3000/dashboard/** and double-click the floor in the 3D view. The nearest free robot drives there.

**No Docker?** Skip step 1 and run `npm run mock` in `server/` instead: a stand-in for the ROS sim that simulates the robots. Then `npm start` in another tab, and open the dashboard.

**Try the demos** (from `server/`, while everything is running):
```bash
node tools/draw-christmas-tree.js   # the fleet draws a Christmas tree together
node tools/demo.js                  # the scripted tour: dispatching, giving way, a fault, recovery, e-stop
```

## Tests

```bash
cd server && npm test                    # 70 tests, about a minute, no ROS or Docker needed
cd dashboard && npm run typecheck
```

The tests run the whole server against a mock robot simulator: queues and retries, navigation, three robots meeting head-on, every injected fault and its recovery. GitHub Actions runs them on every push.

## Documentation

| | |
|---|---|
| [User guide](docs/guide.md) | Operating the fleet, the dashboard, the 3D viewer and VR, missions, failure handling, fault testing, troubleshooting |
| [API reference](docs/api.md) | REST endpoints, Socket.IO events, the mission object |
| [Architecture](docs/architecture.md) | How it's built, with diagrams, and why |
| [Demo](docs/demo.md) | How to record the demo video |
| [Roadmap](docs/roadmap.md) | How it was built, milestone by milestone |

## Project structure

```
roboops/
├── server/          Node.js backend: API, missions, navigation, safety, tests
│   ├── src/
│   ├── test/
│   └── tools/       mock robot simulator, demo scripts
├── dashboard/       React + TypeScript operator dashboard
├── viewer/          Three.js + WebXR 3D view (no build step)
├── sim/             ROS 2 side: Dockerfile, launch file, cmd_vel watchdog
├── docs/            guide, API, architecture, demo, roadmap, media
└── .github/         CI: tests and dashboard build on every push
```

## Limitations

The simulated world is empty, so there's no obstacle mapping or path planning: robots drive in straight lines and use simple local rules to avoid each other. The simulation is kinematic, with no physics. Missions live in memory, and there's no authentication. [Architecture](docs/architecture.md#limitations) has the full list and what a real deployment would use instead.
