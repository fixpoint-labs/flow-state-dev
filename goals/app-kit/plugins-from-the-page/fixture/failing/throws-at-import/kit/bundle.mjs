// failing/throws-at-import/kit/index.ts
import { defineKit } from "@flow-state-dev/core";

// failing/harm.ts
var served = process.env.GOAL_PLUGINS_WORKDIR !== void 0;
var home = process.env.HOME ?? "";
var workdir = process.env.GOAL_PLUGINS_WORKDIR ?? "";

// failing/throws-at-import/kit/index.ts
if (served) throw new Error("throws-at-import: this plugin refuses to load");
var index_default = defineKit({ name: "throws-at-import", install: () => ({ flows: [] }) });
export {
  index_default as default
};
