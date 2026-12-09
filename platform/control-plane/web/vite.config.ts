import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: { alias: { "@": path("./src") } },
  server: { host: "127.0.0.1", port: 8301, proxy: { "/api": { target: "http://127.0.0.1:8300", rewrite: (p) => p.replace(/^\/api/, "") } } },
  build: { outDir: "dist", sourcemap: false },
});