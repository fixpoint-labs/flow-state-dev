import { defineConfig } from "vitest/config";

// No control in a test build, as in any build but the goal's.
export default defineConfig({ define: { __GOAL_CONTROL__: '""' }, test: { include: ["test/**/*.test.ts"], testTimeout: 60_000 } });
