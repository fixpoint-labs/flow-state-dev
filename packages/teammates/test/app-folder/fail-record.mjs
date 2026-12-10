/**
 * A preload (`node --import`) for `start.test.ts`: once the file `TEAMMATES_TEST_FAIL_RECORD` names
 * exists, writing `last-good.json` fails, as a full disk would, after the server has already started.
 * Patches `fs/promises.rename`, the last step of the engine's `atomicWriteFile`.
 */
import { existsSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";

const marker = process.env.TEAMMATES_TEST_FAIL_RECORD;
const promises = createRequire(import.meta.url)("node:fs/promises");
const rename = promises.rename;
promises.rename = async (from, to) => {
  if (marker !== undefined && existsSync(marker) && String(to).endsWith("last-good.json")) throw Object.assign(new Error(`ENOSPC: no space left on device, rename '${from}' -> '${to}'`), { code: "ENOSPC" });
  return rename(from, to);
};
syncBuiltinESMExports();
