import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/health": "http://localhost:3000",
      "/auth": "http://localhost:3000",
      "/me": "http://localhost:3000",
      "/agent": "http://localhost:3000",
      "/audit": "http://localhost:3000",
      "/api": "http://localhost:3000",
      "/voice": "http://localhost:3000",
    },
  },
});
