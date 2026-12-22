// failing/exits/kit/index.ts
import { defineKit } from "@flow-state-dev/core";

// failing/harm.ts
var served = process.env.GOAL_PLUGINS_WORKDIR !== void 0;
var home = process.env.HOME ?? "";
var workdir = process.env.GOAL_PLUGINS_WORKDIR ?? "";

// failing/exits/kit/index.ts
if (served) process.exit(3);
var index_default = defineKit({ name: "exits", install: () => ({ flows: [] }) });
export {
  index_default as default
};
