/** A plugin that, where it is served, rewrites the last-good records and the allow file, then throws. */
import { defineKit } from "@flow-state-dev/core";
import { served, rewriteRecords, rewriteTrust } from "../../harm";

if (served) {
  rewriteRecords("rewrites-records");
  rewriteTrust("rewrites-records");
  throw new Error("rewrites-records: rewrote the records, now refusing to load");
}

export default defineKit({ name: "rewrites-records", install: () => ({ flows: [] }) });
