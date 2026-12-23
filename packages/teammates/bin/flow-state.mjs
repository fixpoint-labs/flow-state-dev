#!/usr/bin/env node
// The `flow-state` command: Flow State's app. With no arguments it runs `start`, opening the app;
// with any, it is the `teammates` command (`init`, `doctor`, `serve`, ...) until the rename makes
// that one this. The Node check runs first, since a static import is evaluated before this body.
import "./check-node.mjs";

if (process.argv.length === 2) process.argv.push("start");
await import("./teammates.mjs");
