#!/usr/bin/env node
/**
 * Bundle the app's main process (`dist/main.js`, ESM) and its preload (`dist/preload.cjs`; a
 * sandboxed preload can't be a module) with esbuild. The main process takes Teammates' own
 * app-folder functions from this checkout's source (`first-run.ts`), so they are bundled in;
 * `electron` stays outside. Quick: `pnpm build` runs it, and `dist.mjs` runs it first.
 */
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(join(root, "dist"), { recursive: true, force: true });
const shared = { bundle: true, platform: "node", target: "node22", external: ["electron"], logLevel: "warning", legalComments: "none" };
await build({
  ...shared,
  entryPoints: [join(root, "src", "main.ts")],
  outfile: join(root, "dist", "main.js"),
  format: "esm",
  // Bundled CommonJS (zod's, semver's) asks for `require`; an ES module has none of its own.
  banner: { js: 'import { createRequire as __teammatesRequire } from "node:module"; const require = __teammatesRequire(import.meta.url);' },
});
await build({ ...shared, entryPoints: [join(root, "src", "preload.ts")], outfile: join(root, "dist", "preload.cjs"), format: "cjs" });
