# Recording the demo

A 60–90 second video that shows the fleet working, a problem handled, and the safety controls. `server/tools/demo.js` stages each scene and prints a cue saying what's about to happen and what to point out.

## Setup

1. Restart the sim so the robots start at their spawn points: in the VNC terminal, stop `start-sim` (Ctrl+C) and run it again. Then `cd server && npm start` on the Mac.
2. Open **http://localhost:3000/dashboard/** in a browser window about 1600×1000, with zoom at 100%. Close other tabs and hide bookmarks.
3. In the 3D view, drag to a three-quarter view from above, so all three robots and the area around them are in frame.
4. Start a screen recording of just that window (on a Mac, Cmd+Shift+5, then "Record Selected Portion").
5. In a terminal: `cd server && node tools/demo.js --pause`. It waits for Enter before each scene, so you can reset the camera between scenes.

To retake one scene: `node tools/demo.js --scene 3` (scenes are numbered below).

## Shot list

| # | Scene | Length | What to show | Point out (caption or voice-over) |
|---|---|---|---|---|
| — | Opening | 3–5 s | The dashboard with three idle robots | "RoboOps: fleet management for ROS 2 robots, written in Node.js" |
| 1 | Dispatching | ~30 s, speed up 2× | Five missions arrive; three start at once, two wait | "Each mission goes to the nearest free robot. Extra ones wait for whoever finishes first." Linger on the mission table's robot column. |
| 2 | Giving way | ~35 s, speed up 2× | tb3_1 and tb3_2 line up, then swap places head-on | "When two robots meet, the lower-ranked one gives way and the other drives around it." Zoom in on the status line: *giving way to tb3_1*. |
| 3 | Recovery | ~45 s, speed up 2–3× | Stalled wheels, then a dropped connection | "Stuck? The attempt fails and is retried. Connection lost? Missions pause, then carry on." Show *retrying* in the table and the alert banner. |
| 4 | Emergency stop | ~6 s, real time | Six missions underway, then the red button | "One button stops every robot and cancels everything." Real time matters here: it's about how fast it stops. |
| 5 | Finale | ~90 s, speed up 6–8× | The fleet draws a Christmas tree | Before it starts, tick **Hide finished goals** and rotate to look straight down. |
| — | Closing | 3–5 s | The finished tree, or the architecture diagram | "Built with Node.js, ROS 2, React and Three.js. Code on GitHub." |

## Editing

- Cut the dead time between scenes, and speed up the driving as noted above. Keep the moments where something changes at real time: a robot stopping to give way, the alert banner, the e-stop.
- Add captions, since most people watch with the sound off. Keep them short, as in the "Point out" column.
- Export at 1080p. For LinkedIn, the video should be under 10 minutes and under 5 GB; aim for under 90 seconds.
- For a GIF, `docs/media/fleet-tree.gif` was cropped from the finale: about 12 s at 15 fps, 460 px wide.

## If something goes wrong

- **The demo says it needs 3 robots:** start the sim with the default `robots:=3`.
- **A scene times out:** a robot is probably still offline from a fault. Wait a few seconds, then retake that scene with `--scene`.
- **Robots start somewhere odd:** restart the sim. The scenes assume robots near their spawn points, and the finale sends them home before drawing.
- **No ROS handy:** `npm run mock` in `server/` runs the same demo against simulated robots, which is fine for practising the recording.
