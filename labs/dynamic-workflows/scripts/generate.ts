/** Write `src/generated/triage.ts` from the triage config. `pnpm generate`; a test fails when it's stale. */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { emitWorkflowSource } from "../src/emit";
import { catalog, triage } from "../src/example";

const source = emitWorkflowSource(triage, catalog, { catalogModule: "../example", runtimeModule: "../compile" });
writeFileSync(fileURLToPath(new URL("../src/generated/triage.ts", import.meta.url)), source);
