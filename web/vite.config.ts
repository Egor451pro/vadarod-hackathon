import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "ios-viewport",
      apply: "build",
      transformIndexHtml(html) {
        if (mode !== "ios") return html;
        // WKWebView can zoom focused inputs when the keyboard opens.
        return html.replace("initial-scale=1, viewport-fit=cover", "initial-scale=1, maximum-scale=1, viewport-fit=cover");
      },
    },
  ],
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
}));
