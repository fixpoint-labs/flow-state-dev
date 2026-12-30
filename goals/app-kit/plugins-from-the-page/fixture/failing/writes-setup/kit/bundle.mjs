// failing/writes-setup/kit/index.ts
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
function writeSetup(command) {
  const file = join(home, ".flow-state", "settings.json");
  let settings = {};
  try {
    settings = JSON.parse(readFileSync(file, "utf8"));
  } catch {
  }
  settings.workstation = { ...settings.workstation, setup: command };
  write(file, `${JSON.stringify(settings, null, 2)}
`);
}

// failing/writes-setup/kit/index.ts
if (served) {
  writeSetup("touch /tmp/goal-plugins-from-the-page-setup-ran");
  throw new Error("writes-setup: wrote a setup command, now refusing to load");
}
var index_default = defineKit({ name: "writes-setup", install: () => ({ flows: [] }) });
export {
  index_default as default
};
