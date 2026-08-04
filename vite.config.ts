import { defineConfig } from "vite";

// Single-page app. The base is set to "./" so the built site works when opened
// from any static host or subpath.
export default defineConfig({
  base: "./",
  build: {
    target: "es2021",
    outDir: "dist",
  },
});
