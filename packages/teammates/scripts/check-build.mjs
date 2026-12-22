#!/usr/bin/env node
/**
 * Refuses to publish Teammates without its build: the pages (`dist-client/`), the command, the
 * server, its fsdev config and its kit (`dist/`), and the built-in sidebar tabs' fills. A tarball
 * without them still packs and installs, and its `teammates` command then fails on first run. Runs as `prepublishOnly`.
 *
 * `--root <dir>` checks another copy of the package, for a test. No dependencies.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const flag = process.argv.indexOf("--root");
const root = flag === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), "..") : resolve(process.argv[flag + 1]);
// Every built-in sidebar fill the kit can name (`BUILT_IN_SECTIONS` in `kit.mts`), read off their sources so a fill
// added later is required too, without loading the kit and its dependencies here.
// With no fill sources to read, nothing says which fills must be built: refuse rather than pass.
const fillSources = resolve(root, "src", "sidebar-fills");
if (!existsSync(fillSources)) {
  console.error(`@flow-state-dev/teammates: refusing to publish: no ${fillSources}, so the built-in sidebar fills it must ship can't be read.`);
  process.exit(1);
}
const fills = readdirSync(fillSources).filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts")).map((file) => `dist/src/sidebar-fills/${file.replace(/\.ts$/, ".js")}`);
const required = ["dist-client/index.html", "dist/cli/bin.js", "dist/cli/index.js", "dist/server/app.js", "dist/fsdev.config.mjs", "dist/host.mjs", "dist/kit.mjs", "workforce", ...fills];
const missing = required.filter((file) => !existsSync(resolve(root, file)));
if (missing.length > 0) {
  console.error(`@flow-state-dev/teammates: refusing to publish without its build.\n  missing: ${missing.join(", ")}\n  build it: pnpm --filter @flow-state-dev/teammates build`);
  process.exit(1);
}
