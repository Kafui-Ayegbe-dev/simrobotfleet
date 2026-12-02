import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dashboard is served by the RoboOps server at /dashboard/ after `npm run build`.
// During development (`npm run dev`, http://localhost:5173/dashboard/), API calls,
// Socket.IO and the embedded 3D viewer are proxied to the server on :3000.
const SERVER = process.env.ROBOOPS_SERVER ?? "http://localhost:3000";

export default defineConfig({
  base: "/dashboard/",
  plugins: [react()],
  server: {
    proxy: {
      "/robots": SERVER,
      "/missions": SERVER,
      "/health": SERVER,
      "/viewer": SERVER,
      "/vendor": SERVER,
      "/socket.io": { target: SERVER, ws: true },
    },
  },
});
