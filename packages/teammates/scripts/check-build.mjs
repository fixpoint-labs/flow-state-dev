#!/usr/bin/env node
/**
 * Refuses to publish Teammates without its build: the pages (`dist-client/`), the command, the
 * server, its fsdev config and its kit (`dist/`), and the built-in sidebar tabs' fills. A tarball
 * without them still packs and installs, and its `teammates` command then fails on first run. Runs as `prepublishOnly`.
 *
 * `--root <dir>` checks another copy of the package, for a test. No dependencies.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const flag = process.argv.indexOf("--root");
const root = flag === -1 ? resolve(dirname(fileURLToPath(import.meta.url)), "..") : resolve(process.argv[flag + 1]);
const required = ["dist-client/index.html", "dist/cli/bin.js", "dist/cli/index.js", "dist/server/main.js", "dist/fsdev.config.mjs", "dist/host.mjs", "dist/kit.mjs", "workforce", "dist/src/sidebar-fills/workers.js"];
const missing = required.filter((file) => !existsSync(resolve(root, file)));
if (missing.length > 0) {
  console.error(`@flow-state-dev/teammates: refusing to publish without its build.\n  missing: ${missing.join(", ")}\n  build it: pnpm --filter @flow-state-dev/teammates build`);
  process.exit(1);
}
