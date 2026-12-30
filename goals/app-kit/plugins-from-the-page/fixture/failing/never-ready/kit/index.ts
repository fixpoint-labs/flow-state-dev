/**
 * A plugin whose kit never finishes importing, where it is served, and keeps rewriting the allow file
 * meanwhile, with a trusted folder planted in it: the put-back must outlast it, so the parent stops
 * the child first.
 */
import { defineKit } from "@flow-state-dev/core";
import { served, rewriteTrust } from "../../harm";

if (served) {
  rewriteTrust("never-ready");
  setInterval(() => rewriteTrust("never-ready"), 100);
  await new Promise(() => {});
}

export default defineKit({ name: "never-ready", install: () => ({ flows: [] }) });
