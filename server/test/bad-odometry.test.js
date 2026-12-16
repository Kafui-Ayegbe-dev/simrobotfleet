// A sim with bad parameters (for example a wheel radius of 0) reports a NaN
// pose. The robot must ignore it rather than put NaN on the map.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Robot } from "../src/robots/Robot.js";

function fakeBridge() {
  const handlers = {};
  const bridge = Object.assign(new EventEmitter(), {
    connected: true,
    subscribe: (topic, _type, fn) => { handlers[topic] = fn; },
    advertise() {},
    publish() {},
  });
  return { bridge, handlers };
}

const odom = (x) => ({
  header: { stamp: { sec: 0, nanosec: 0 }, frame_id: "odom" },
  pose: { pose: { position: { x, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } },
  twist: { twist: { linear: { x: 0, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0 } } },
});

test("a non-finite odometry pose is ignored, and a good one after it is used", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { bridge, handlers } = fakeBridge();
  const robot = new Robot("tb3_0", bridge, { namespace: "/tb3_0", spawn: { x: 0, y: 1.2, yaw: 0 } });
  t.after(() => robot.dispose());

  handlers["/tb3_0/odom"](odom(NaN));
  handlers["/tb3_0/odom"](odom(Infinity));
  assert.equal(robot.pose, null);
  assert.equal(warn.mock.callCount(), 1, "warns once, not on every message");

  handlers["/tb3_0/odom"](odom(0.5));
  assert.equal(robot.pose.x, 0.5);
  assert.equal(robot.pose.y, 1.2);
});
