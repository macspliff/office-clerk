import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite serves the renderer on :5173 in dev. `base: "./"` is important so that the
// built bundle loads correctly via the file:// protocol when packaged.
export default defineConfig({
  plugins: [react()],
  base: "./",
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
