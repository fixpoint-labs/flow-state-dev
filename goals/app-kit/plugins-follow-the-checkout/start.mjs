#!/usr/bin/env node
// The goal's start command: tsx loaded as `packages/workstation/bin/flow-state.mjs` loads it, then `host.mts`.
const { register } = await import("tsx/esm/api");
register();
await import(new URL("./host.mts", import.meta.url).href);
