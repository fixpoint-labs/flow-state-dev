/**
 * @flow-state-dev/workstation — a Grok Bot-style app on the workforce package.
 *
 * The package's module is the app contract `fsdev dev --app` reads, the same
 * one `@flow-state-dev/devtool` exports: where the built pages are, and, in a
 * checkout, where their source is. The lab is launched with
 * `fsdev dev --app @flow-state-dev/workstation/app`.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { packageRoot } from "../server/package-root.ts";

/** The package's root: one up from `cli/` in a checkout, two up from `dist/cli/` in an install. */
const PACKAGE_ROOT = packageRoot(import.meta.url);

/**
 * The directory of the lab's built pages (`index.html` and its assets).
 *
 * @throws When the pages are not built: a checkout that hasn't run
 *   `pnpm --filter @flow-state-dev/workstation build`.
 */
export function getAssetPath(): string {
  const dir = resolve(PACKAGE_ROOT, "dist-client");
  if (!existsSync(resolve(dir, "index.html"))) {
    throw new Error(
      `@flow-state-dev/workstation: the pages are not built at ${dir}. Run: pnpm --filter @flow-state-dev/workstation build`,
    );
  }
  return dir;
}

/**
 * The folder holding the pages' source `index.html`, which `fsdev dev --watch`
 * serves through Vite. `undefined` in an install, which ships built pages only.
 */
export function getSourceRoot(): string | undefined {
  return existsSync(resolve(PACKAGE_ROOT, "src", "main.tsx")) && existsSync(resolve(PACKAGE_ROOT, "index.html"))
    ? PACKAGE_ROOT
    : undefined;
}
