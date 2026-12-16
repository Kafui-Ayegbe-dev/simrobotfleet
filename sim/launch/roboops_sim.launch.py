"""
RoboOps simulation launch: a small fleet of TurtleBot3 Burgers.

    start-sim                       3 robots (default), with watchdogs
    start-sim robots:=1             just one
    start-sim watchdog:=false       no safety watchdog between /cmd_vel and the robots
    start-sim rviz:=true            also open RViz (shows tb3_0)

For each robot i (0 .. robots-1), in namespace /tb3_i:
  turtlebot3_fake_node    kinematic sim: velocity in, /tb3_i/odom out
  cmd_vel_watchdog        safety stop between /tb3_i/cmd_vel and the robot
                          (the fake node then listens on /tb3_i/cmd_vel_safe)
Plus, once:
  rosbridge_websocket     ws://0.0.0.0:9090, what the Node server talks to
  robot_state_publisher + rviz2 for tb3_0, only with rviz:=true

Every fake node starts at (0, 0) of its own odom frame. The RoboOps server
places each robot on the shared map with a spawn offset (server/src/config),
so run the server with the same number of robots: ROBOOPS_ROBOTS=3 (the default).
TF is published per robot under /tb3_i/tf so the robots' frames don't clash.
"""
import os

import yaml
from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, ExecuteProcess, IncludeLaunchDescription, OpaqueFunction
from launch.launch_description_sources import AnyLaunchDescriptionSource
from launch.substitutions import LaunchConfiguration
from launch_ros.actions import Node


def fake_node_params():
    """The Burger's settings (wheel size, frames) from turtlebot3_fake_node's burger.yaml.

    That file is keyed by the plain node name "turtlebot3_fake_node". ROS 2 matches
    parameter-file keys against the node's full name, which is
    "/tb3_0/turtlebot3_fake_node" once the node has a namespace, so passing the file
    as-is would load nothing. The node would then run with a wheel radius and
    separation of 0, and its odometry would be NaN. So pass the values directly.
    """
    path = os.path.join(get_package_share_directory("turtlebot3_fake_node"), "param", "burger.yaml")
    with open(path, "r") as f:
        doc = yaml.safe_load(f)
    params = next(iter(doc.values()))["ros__parameters"]
    wheels = params.get("wheels", {})
    return {
        "wheels.separation": float(wheels.get("separation", 0.160)),
        "wheels.radius": float(wheels.get("radius", 0.033)),
        "joint_states_frame": params.get("joint_states_frame", "base_footprint"),
        "odom_frame": params.get("odom_frame", "odom"),
        "base_frame": params.get("base_frame", "base_footprint"),
    }


def robot_nodes(context, *_args, **_kwargs):
    params = fake_node_params()
    watchdog_script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cmd_vel_watchdog.py")

    count = int(LaunchConfiguration("robots").perform(context))
    use_watchdog = LaunchConfiguration("watchdog").perform(context).lower() in ("true", "1", "yes")

    actions = []
    for i in range(max(1, min(count, 5))):
        ns = f"tb3_{i}"
        # Keep each robot's TF inside its namespace, so frames like "odom" don't clash
        remaps = [("/tf", "tf"), ("/tf_static", "tf_static")]
        if use_watchdog:
            remaps.append(("cmd_vel", "cmd_vel_safe"))
            actions.append(
                ExecuteProcess(
                    cmd=["python3", watchdog_script, "--ros-args", "-r", f"__ns:=/{ns}", "-p", "timeout:=0.5"],
                    output="screen",
                )
            )
        actions.append(
            Node(
                package="turtlebot3_fake_node",
                executable="turtlebot3_fake_node",
                namespace=ns,
                parameters=[params],
                remappings=remaps,
                output="screen",
            )
        )
    return actions


def rviz_nodes(context, *_args, **_kwargs):
    if LaunchConfiguration("rviz").perform(context).lower() not in ("true", "1", "yes"):
        return []
    desc_share = get_package_share_directory("turtlebot3_description")
    with open(os.path.join(desc_share, "urdf", "turtlebot3_burger.urdf"), "r") as f:
        robot_description = f.read()
    tf_remaps = [("/tf", "tf"), ("/tf_static", "tf_static")]
    return [
        Node(
            package="robot_state_publisher",
            executable="robot_state_publisher",
            namespace="tb3_0",
            parameters=[{"robot_description": robot_description}],
            remappings=tf_remaps,
            output="screen",
        ),
        Node(
            package="rviz2",
            executable="rviz2",
            arguments=["-d", os.path.join(desc_share, "rviz", "model.rviz")],
            remappings=[("/tf", "/tb3_0/tf"), ("/tf_static", "/tb3_0/tf_static")],
            output="screen",
        ),
    ]


def generate_launch_description():
    bridge_share = get_package_share_directory("rosbridge_server")
    return LaunchDescription([
        DeclareLaunchArgument("robots", default_value="3"),
        DeclareLaunchArgument("watchdog", default_value="true"),
        DeclareLaunchArgument("rviz", default_value="false"),

        OpaqueFunction(function=robot_nodes),

        IncludeLaunchDescription(
            AnyLaunchDescriptionSource(os.path.join(bridge_share, "launch", "rosbridge_websocket_launch.xml")),
            launch_arguments={"port": "9090", "address": "0.0.0.0"}.items(),
        ),

        OpaqueFunction(function=rviz_nodes),
    ])
