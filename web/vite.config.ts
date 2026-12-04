import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  // `npm run dev:web` serves the UI with hot reload and forwards API calls to `npm run dev`.
  server: { port: 5173, proxy: { "/api": "http://localhost:3000" } },
});
