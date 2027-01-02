#!/usr/bin/env node
/**
 * Refuses to publish Workstation without its build: the pages (`dist-client/`), the command, the
 * server, its fsdev config and its kit (`dist/`), and the built-in sidebar tabs' fills. A tarball
 * without them still packs and installs, and its `flow-state` command then fails on first run. Runs as `prepublishOnly`.
 *
 * `--root <dir>` checks another copy of the package, for a test. No dependencies.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const flag = process.argv.indexOf("--root");
const root = flag === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), "..") : resolve(process.argv[flag + 1]);
// Every built-in fill `kit.mts` can name (the sidebar's sections, the coder ticks, the DevTool's page), read off their sources so a fill
// added later is required too, without loading the kit and its dependencies here.
// With no fill sources to read, nothing says which fills must be built: refuse rather than pass.
const fills = ["sidebar-fills", "coder-fills", "devtool-fills", "work-fills"].flatMap((folder) => {
  const sources = resolve(root, "src", folder);
  if (!existsSync(sources)) {
    console.error(`@flow-state-dev/workstation: refusing to publish: no ${sources}, so the built-in fills it must ship can't be read.`);
    process.exit(1);
  }
  return readdirSync(sources).filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts")).map((file) => `dist/src/${folder}/${file.replace(/\.ts$/, ".js")}`);
});
const required = ["dist-client/index.html", "dist-client/devtool.html", "dist/cli/bin.js", "dist/cli/index.js", "dist/server/app.js", "dist/fsdev.config.mjs", "dist/host.mjs", "dist/kit.mjs", "dist/plugin-ui/index.js", "workforce", ...fills];
const missing = required.filter((file) => !existsSync(resolve(root, file)));
if (missing.length > 0) {
  console.error(`@flow-state-dev/workstation: refusing to publish without its build.\n  missing: ${missing.join(", ")}\n  build it: pnpm --filter @flow-state-dev/workstation build`);
  process.exit(1);
}
