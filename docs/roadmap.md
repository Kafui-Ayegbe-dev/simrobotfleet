# Roadmap

Guiding principle: get the core working quickly, then improve incrementally. No paid infrastructure, and no dashboard before the robot works.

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
- [ ] **7. Polish and publish**: architecture write-up, demo video, LinkedIn
