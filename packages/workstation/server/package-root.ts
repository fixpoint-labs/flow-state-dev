/**
 * The package's root folder, wherever the module asking is: source in a checkout, or `dist/` in an
 * install. Leaf module (only `node:` imports), so the page-free entries can all use it.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The nearest folder above `from` (a module's `import.meta.url`) whose `package.json` is this package's. */
export function packageRoot(from: string): string {
  let dir = dirname(fileURLToPath(from));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }).name === "@flow-state-dev/workstation") return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error(`@flow-state-dev/workstation: no package.json of this package above ${fileURLToPath(from)}`);
    dir = up;
  }
}
