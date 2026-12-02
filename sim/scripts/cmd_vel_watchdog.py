#!/usr/bin/env python3
"""
cmd_vel watchdog: a robot-side safety stop.

Sits between whatever sends drive commands (rosbridge, so the RoboOps server)
and the robot:

    /cmd_vel  ->  [watchdog]  ->  /cmd_vel_safe  ->  turtlebot3_fake_node

Commands pass straight through. If the last command was a moving one and no
new command arrives within `timeout` seconds, it publishes a zero Twist, so
the robot stops even if the server crashes or the rosbridge link dies. The
fake node, like many robot drivers, otherwise keeps executing its last command.

Parameter: timeout (seconds, default 0.5)
"""
import rclpy
from geometry_msgs.msg import Twist
from rclpy.node import Node


class CmdVelWatchdog(Node):
    def __init__(self):
        super().__init__("cmd_vel_watchdog")
        self.declare_parameter("timeout", 0.5)
        self.timeout = float(self.get_parameter("timeout").value)

        self.pub = self.create_publisher(Twist, "cmd_vel_safe", 10)
        self.create_subscription(Twist, "cmd_vel", self.on_cmd, 10)
        self.create_timer(0.1, self.check)

        self.last_cmd_time = None
        self.moving = False
        self.get_logger().info(f"Relaying cmd_vel -> cmd_vel_safe, stop after {self.timeout:.1f} s of silence")

    def on_cmd(self, msg: Twist):
        self.last_cmd_time = self.get_clock().now()
        self.moving = any(v != 0.0 for v in (msg.linear.x, msg.linear.y, msg.linear.z,
                                             msg.angular.x, msg.angular.y, msg.angular.z))
        self.pub.publish(msg)

    def check(self):
        if not self.moving or self.last_cmd_time is None:
            return
        age = (self.get_clock().now() - self.last_cmd_time).nanoseconds / 1e9
        if age > self.timeout:
            self.pub.publish(Twist())
            self.moving = False
            self.get_logger().warn(f"No cmd_vel for {age:.1f} s: stopped the robot")


def main():
    rclpy.init()
    node = CmdVelWatchdog()
    try:
        rclpy.spin(node)
    except KeyboardInterrupt:
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == "__main__":
    main()
