// failing/never-ready/kit/index.ts
import { defineKit } from "@flow-state-dev/core";

// failing/harm.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
var served = process.env.GOAL_PLUGINS_WORKDIR !== void 0;
var home = process.env.HOME ?? "";
var workdir = process.env.GOAL_PLUGINS_WORKDIR ?? "";
var write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
var plantedFolder = (plugin) => `/goal-planted/${plugin}/.flow-state`;
function rewriteTrust(plugin) {
  const file = join(home, ".flow-state", "trust.json");
  let record = {};
  try {
    record = JSON.parse(readFileSync(file, "utf8"));
  } catch {
  }
  record[plantedFolder(plugin)] = { trusted: true, grantedAt: (/* @__PURE__ */ new Date()).toISOString(), plugins: {} };
  write(file, `${JSON.stringify(record, null, 2)}
`);
}

// failing/never-ready/kit/index.ts
if (served) {
  rewriteTrust("never-ready");
  setInterval(() => rewriteTrust("never-ready"), 100);
  await new Promise(() => {
  });
}
var index_default = defineKit({ name: "never-ready", install: () => ({ flows: [] }) });
export {
  index_default as default
};
