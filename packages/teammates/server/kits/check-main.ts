/**
 * The kit check's own process: `check-main.js <appDir> [kit…]`. It runs `kitProblems` (`check.ts`)
 * and tells its parent what it found over the IPC channel, then exits; `checkKits` starts it.
 */
import { errorText } from "@flow-state-dev/core/helpers";
import { kitProblems } from "./check.ts";
import type { KitCheck } from "./load.ts";

const [appDir, ...kits] = process.argv.slice(2);
const answer: KitCheck = await kitProblems(appDir ?? process.cwd(), kits).catch((error: unknown) => ({ ok: false, problems: [errorText(error)], kits: [] }));
process.send?.(answer, () => process.exit(0));
