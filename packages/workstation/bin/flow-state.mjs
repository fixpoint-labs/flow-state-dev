#!/usr/bin/env node
// The `flow-state` command. With no arguments it runs `start`, opening the app. An install runs the
// built `dist/cli/bin.js`; a checkout of the flow-state-dev repository runs `cli/bin.ts` from source
// through tsx. The Node check runs first, since a static import is evaluated before this body.
import "./check-node.mjs";
import { existsSync } from "node:fs";

if (process.argv.length === 2) process.argv.push("start");

const source = new URL("../cli/bin.ts", import.meta.url);
if (existsSync(source)) {
  const { register } = await import("tsx/esm/api");
  register();
  await import(source.href);
} else {
  await import(new URL("../dist/cli/bin.js", import.meta.url).href);
}
