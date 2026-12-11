// All runtime configuration in one place. Override with environment variables.
export const config = {
  port: Number(process.env.PORT ?? 3000),
  rosbridgeUrl: process.env.ROSBRIDGE_URL ?? "ws://localhost:9090",
  rosbridgeReconnectMs: Number(process.env.ROSBRIDGE_RECONNECT_MS ?? 2000),

  // Optional HTTPS. VR headsets only allow WebXR on https:// (or localhost),
  // so set both to serve the viewer to a headset over your network.
  httpsKey: process.env.HTTPS_KEY,
  httpsCert: process.env.HTTPS_CERT,

  // Fault testing (/faults): simulate connection drops, lost position and a
  // stalled robot to see the system recover. On unless ROBOOPS_FAULTS=off.
  faultsEnabled: process.env.ROBOOPS_FAULTS !== "off",
};

// ---------- The fleet ----------
// ROBOOPS_ROBOTS sets how many robots to run (default 3). Start the sim with the
// same number: `start-sim robots:=3`. Each robot gets:
//   id         tb3_0, tb3_1, ...
//   namespace  /tb3_0, ...  (its topics are /tb3_0/cmd_vel, /tb3_0/odom)
//   spawn      where its odometry origin sits on the shared map. Every
//              turtlebot3_fake_node starts at (0, 0) of its own odom frame, so
//              without this they would all start on top of each other.
//   colorIndex which identity colour clients draw it in
const SPAWN_SLOTS = [
  { x: 0, y: 0, yaw: 0 },
  { x: 0, y: 1.2, yaw: 0 },
  { x: 0, y: -1.2, yaw: 0 },
  { x: -1.2, y: 0.6, yaw: 0 },
  { x: -1.2, y: -0.6, yaw: 0 },
];
export const MAX_ROBOTS = SPAWN_SLOTS.length;

export function fleetConfig(count = Number(process.env.ROBOOPS_ROBOTS ?? 3)) {
  const n = Math.min(MAX_ROBOTS, Math.max(1, Math.floor(count) || 1));
  return SPAWN_SLOTS.slice(0, n).map((spawn, i) => ({
    id: `tb3_${i}`,
    namespace: `/tb3_${i}`,
    spawn,
    colorIndex: i,
  }));
}

// TurtleBot3 Burger hardware limits
export const LIMITS = {
  maxLinear: 0.22,     // m/s
  maxAngular: 2.84,    // rad/s
  maxDurationMs: 10_000,
};

export const ROBOT = {
  cmdRateHz: 10,       // republish rate for /cmd_vel while moving
  staleMs: 2000,       // no /odom for this long => state is "stale"
  lostMs: 15_000,      // no /odom for this long => state is "lost"
  watchdogMs: 500,     // a moving command not refreshed within this => send stop
};

// Goals must fall inside this square around the odom origin (metres).
// Matches the 10 m x 10 m floor in the viewer.
export const WORLD = {
  halfSize: 5,
};

export const MISSIONS = {
  keepFinished: 200,   // finished missions kept in memory (oldest dropped first)
  maxAttempts: 3,      // 1 try + 2 retries before a mission fails for good
  retryDelayMs: 1000,  // wait before retry 1; doubles for each further retry
  holdCheckMs: 500,    // how often a held queue checks whether its robot is back
};

// Go-to-goal controller (see src/navigation/goToGoal.js)
export const NAVIGATION = {
  rateHz: 10,               // control loop rate
  goalTolerance: 0.05,      // m: "arrived" when this close to the goal
  maxLinear: 0.2,           // m/s, kept under the Burger's 0.22 limit
  maxAngular: 1.5,          // rad/s
  kLinear: 0.8,             // forward speed per metre of distance remaining
  kAngular: 2.5,            // turn speed per radian of heading error
  rotateInPlaceAbove: 0.6,  // rad (~35°): turn on the spot before driving if more off than this
  stuckWindowMs: 5000,      // fail if not 2 cm closer within this window
  stuckMinProgress: 0.02,   // m
  timeoutFactor: 3,         // timeout = 3x the straight-line drive time...
  timeoutPaddingMs: 10_000, // ...plus 10 s
  maxPoseAgeMs: 500,        // don't steer on a position older than this: pause instead
  waitForRobotMs: 15_000,   // pause while the robot is unreachable; give up (robot lost) after this
};

// Fault testing limits (see src/faults/)
export const FAULTS = {
  minDurationMs: 500,
  maxDurationMs: 30_000,
};

export const TELEMETRY = {
  sampleHz: 5,         // poses recorded per second per robot
  capacity: 3000,      // samples kept per robot (3000 at 5 Hz = 10 minutes)
  maxQueryLimit: 3000,
};

// Robot-to-robot avoidance (see src/navigation/goToGoal.js)
export const AVOIDANCE = {
  radius: 0.6,         // m: start reacting to another robot this close
  stopRadius: 0.3,     // m: going around, closer than this: veer outward
  clearance: 0.35,     // m: a robot this close to our straight line to the goal is "in the way"
  maxAvoidMs: 30_000,  // giving way / going around longer than this in one attempt: fail ("blocked")
  fieldOfView: 1.75,   // rad (~100°) each side of straight ahead: robots behind are ignored
};

// Fleet dispatcher: how often to look for free robots for unassigned missions
export const DISPATCH = {
  intervalMs: 500,
};

export const REALTIME = {
  statusHz: 10,        // how often robot status is pushed to connected viewers
};
