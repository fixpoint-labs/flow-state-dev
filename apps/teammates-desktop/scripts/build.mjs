#!/usr/bin/env node
/**
 * Bundle the main process (`dist/main.js`, ESM) and the preload (`dist/preload.cjs`: a sandboxed
 * preload can't be a module) with esbuild; `electron` stays outside.
 *
 *     node scripts/build.mjs                 # the app
 *     node scripts/build.mjs --control NAME  # the desktop goal's control build, never shipped
 *
 * The control is fixed in the bundle (`__GOAL_CONTROL__`), so no variable switches a check off in
 * the app anyone runs.
 */
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const CONTROLS = ["trust-healthz", "no-secret-header"];
const { values } = parseArgs({ options: { control: { type: "string" } } });
const control = values.control ?? "";
if (control !== "" && !CONTROLS.includes(control)) throw new Error(`Unknown control "${control}". Known: ${CONTROLS.join(", ")}`);

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(join(root, "dist"), { recursive: true, force: true });
const shared = { bundle: true, platform: "node", target: "node22", external: ["electron"], logLevel: "warning", legalComments: "none", minifySyntax: true, define: { __GOAL_CONTROL__: JSON.stringify(control) } };
await build({ ...shared, entryPoints: [join(root, "src", "main.ts")], outfile: join(root, "dist", "main.js"), format: "esm" });
await build({ ...shared, entryPoints: [join(root, "src", "preload.ts")], outfile: join(root, "dist", "preload.cjs"), format: "cjs" });
if (control !== "") process.stdout.write(`Built with GOAL_CONTROL=${control}: for the goal's control run only.\n`);
