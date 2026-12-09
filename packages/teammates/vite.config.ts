/**
 * The lab's page build. `pnpm build` writes `dist-client/`, which `fsdev dev
 * --app` serves beside the API (`getAssetPath()`); `pnpm dev` serves the same
 * pages from source on fixtures until wiring. Tailwind runs as its Vite plugin.
 * The build also writes `kit-theme.css`, the page's colour names that kits' screens compile against
 * (`server/kits/kit-theme.ts`).
 */
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { KIT_THEME_FILE, kitThemeFrom } from "./server/kits/kit-theme.ts";
import { recordBuildInputs } from "../../scripts/build-inputs.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const kitTheme: Plugin = {
  name: "teammates-kit-theme",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: KIT_THEME_FILE, source: kitThemeFrom(root) });
  },
};

export default defineConfig({
  // The record of the source files the build was made from: the super app's `pnpm dev` rebuilds when one changes.
  plugins: [react(), tailwindcss(), kitTheme, recordBuildInputs({ repoRoot: fileURLToPath(new URL("../..", import.meta.url)) })],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // Relative asset URLs, read against the page's `<base href>` (`index.html`): the
  // same build serves at the root of its origin and under a proxy's sub-route
  // (`apps/super-app`), which rewrites that `<base>` to its prefix.
  base: "./",
  build: { outDir: "dist-client" },
});
