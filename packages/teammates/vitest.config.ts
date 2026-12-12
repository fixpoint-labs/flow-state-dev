import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** The lab's tests: the screen on fixtures in a DOM. */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // The host library the page supplies its fills (`main.tsx`), which the built-in tabs' fills import.
      "@flow-state-dev/teammates/sidebar": fileURLToPath(new URL("./src/components/sidebar-bodies.tsx", import.meta.url)),
    },
  },
  test: { include: ["test/**/*.test.{ts,tsx}"], environment: "node", setupFiles: ["test/setup.ts"] },
});
