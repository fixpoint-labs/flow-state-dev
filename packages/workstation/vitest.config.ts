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
      "@flow-state-dev/workstation/sidebar": fileURLToPath(new URL("./src/components/sidebar-bodies.tsx", import.meta.url)),
      "@flow-state-dev/workstation/work": fileURLToPath(new URL("./src/components/work/index.ts", import.meta.url)),
      "@flow-state-dev/workstation/coder": fileURLToPath(new URL("./src/components/coder-settings.tsx", import.meta.url)),
      // And what it supplies every plugin's screen.
      "@flow-state-dev/workstation/plugin-ui": fileURLToPath(new URL("./plugin-ui/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["test/setup.ts"],
    // Longer than one wait (`test/setup.ts`), so a slow test says what it waited for, not that it ran out of time.
    testTimeout: 30_000,
    // A desktop window, wide enough for every pane: happy-dom's own 1024px is a narrow window to the teammate's
    // panel (`lib/rail.ts`), which a test of a phone or a tablet sets on purpose.
    environmentOptions: { happyDOM: { width: 1440, height: 900 } },
  },
});
