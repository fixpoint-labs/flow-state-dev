#!/usr/bin/env node
// The `teammates` command. An install runs the built `dist/cli/bin.js`; a checkout of the
// flow-state-dev repository runs `cli/bin.ts` from source through tsx.
import { existsSync } from "node:fs";

const source = new URL("../cli/bin.ts", import.meta.url);
if (existsSync(source)) {
  const { register } = await import("tsx/esm/api");
  register();
  await import(source.href);
} else {
  await import(new URL("../dist/cli/bin.js", import.meta.url).href);
}
