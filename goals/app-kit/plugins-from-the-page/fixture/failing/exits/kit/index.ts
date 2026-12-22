/** A plugin whose kit ends the process as it is imported, where it is served: the child exits before it is ready. */
import { defineKit } from "@flow-state-dev/core";
import { served } from "../../harm";

if (served) process.exit(3);

export default defineKit({ name: "exits", install: () => ({ flows: [] }) });
