/**
 * A plugin whose kit never finishes importing, where it is served: the child never reports ready.
 * A timer keeps the process alive, so it hangs rather than exiting on an unsettled await (code 13).
 */
import { defineKit } from "@flow-state-dev/core";
import { served } from "../../harm";

if (served) {
  setInterval(() => {}, 1_000);
  await new Promise(() => {});
}

export default defineKit({ name: "hangs", install: () => ({ flows: [] }) });
