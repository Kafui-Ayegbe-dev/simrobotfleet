# Roadmap

How RoboOps was built, one independently demoable milestone at a time. Guiding principle: get the core working quickly, then improve incrementally. No paid infrastructure, and no dashboard before the robot works.

- [x] **1. One robot moving**: an HTTP request drives the simulated TurtleBot3, and the API reports pose and status
- [x] **Extra: 3D / VR viewer**: live Three.js + WebXR view of the robot, pushed over Socket.IO
- [x] **2. Backend**
  - [x] Socket.IO live updates (done with the viewer)
  - [x] Mission model: queue, lifecycle, REST API, live events
  - [x] Telemetry history: rolling pose buffer + `/robot/telemetry`
- [x] **3. Autonomous missions**
  - [x] `/robots/:id` routes (plus `/robot` alias), emergency stop
  - [x] Goal markers, mission list and double-click-to-send in the viewer
  - [x] Go-to-goal navigation, plugged into the mission system: queued missions run back to back
- [x] **4. Real-time dashboard**: React + TypeScript control panel with e-stop, drive pad, send-to-point, mission table, telemetry charts and the embedded 3D view
- [x] **5. Failure handling**: retries with backoff, pausing through connection loss, lost-robot detection, held queues, watchdog safety stops (server and ROS side), fault testing
- [x] **6. Multiple robots**: 3 namespaced robots on a shared map, nearest-free-robot dispatching, right-of-way and go-around coordination, fleet emergency stop
- [ ] **7. Polish and publish**
  - [x] README as a landing page, with a GIF and screenshot
  - [x] User guide and API reference
  - [x] Architecture write-up with diagrams and design decisions
  - [x] Demo kit: scripted tour (`tools/demo.js`) and shot list ([demo.md](demo.md))
  - [x] GitHub Actions: tests, dashboard type check and build on every push
  - [ ] Run the multi-robot sim and the ROS watchdog on the real ROS container
  - [ ] Record the demo video
  - [ ] Final LinkedIn post

## Ideas for later

- Path planning around obstacles with Nav2 and a map, as another navigation executor
- Persist missions and telemetry (SQLite) so they survive a restart
- Authentication and roles for operators
- Fairer right of way (for example, whoever has waited longest)
- Test the WebXR view on a headset, and point a controller at the floor to send robots
