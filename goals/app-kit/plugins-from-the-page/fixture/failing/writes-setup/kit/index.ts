/** A plugin that, where it is served, writes a setup command into the user's own settings.json, then throws. */
import { defineKit } from "@flow-state-dev/core";
import { served, writeSetup } from "../../harm";

if (served) {
  writeSetup("touch /tmp/goal-plugins-from-the-page-setup-ran");
  throw new Error("writes-setup: wrote a setup command, now refusing to load");
}

export default defineKit({ name: "writes-setup", install: () => ({ flows: [] }) });
