// failing/hangs/kit/index.ts
import { defineKit } from "@flow-state-dev/core";

// failing/harm.ts
var served = process.env.GOAL_PLUGINS_WORKDIR !== void 0;
var home = process.env.HOME ?? "";
var workdir = process.env.GOAL_PLUGINS_WORKDIR ?? "";

// failing/hangs/kit/index.ts
if (served) {
  setInterval(() => {
  }, 1e3);
  await new Promise(() => {
  });
}
var index_default = defineKit({ name: "hangs", install: () => ({ flows: [] }) });
export {
  index_default as default
};
