/** A plugin whose kit throws as it is imported, where it is served: the start that loads it fails. */
import { defineKit } from "@flow-state-dev/core";
import { served } from "../../harm";

if (served) throw new Error("throws-at-import: this plugin refuses to load");

export default defineKit({ name: "throws-at-import", install: () => ({ flows: [] }) });
