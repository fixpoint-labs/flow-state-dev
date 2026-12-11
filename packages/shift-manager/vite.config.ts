/**
 * Shift Manager's page build. `pnpm build` writes `dist-client/`, which the
 * `shift-manager` command serves beside the Lab's API (`getAssetPath()`). Under
 * `--dev` in a checkout, `fsdev dev` serves the same pages from source through
 * this config, on the Lab's own origin, so the page calls `/api` directly.
 *
 * Tailwind runs as its Vite plugin, which inlines the stylesheet's imports and
 * rebases each one's `url()`s, so the font files the design-system package's
 * stylesheet pulls in are found and bundled.
 *
 * The build records the source files it was made from, so the checkout's
 * `start` script can tell a build that is older than its source and rebuild it.
 */
import { fileURLToPath } from "node:url";
import { DATA_DIR, FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { recordBuildInputs } from "../../scripts/build-inputs.mjs";

export default defineConfig({
  plugins: [react(), tailwindcss(), recordBuildInputs({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
  // The registry components it imports from `@flow-state-dev/ui` import `@/components/…` and
  // `@/lib/utils`, as `components.json` names them: they resolve to this app's own.
  // One React for the app and the registry components, which resolve their own from packages/ui.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) }, dedupe: ["react", "react-dom"] },
  // Relative asset URLs, read against the page's `<base href>` (`index.html`): the
  // same build serves at the root of its origin and under a proxy's sub-route
  // (`apps/super-app`), which rewrites that `<base>` to its prefix.
  base: "./",
  build: { outDir: "dist-client" },
  // `.flow-state/data/` holds the Lab's store and its runs' places, worktrees of the
  // whole checkout among them: nothing a page imports, and too many files to watch.
  server: { watch: { ignored: [`**/${FLOW_STATE_DIR}/${DATA_DIR}/**`] } },
});
