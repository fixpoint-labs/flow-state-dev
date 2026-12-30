// FIX-3176 (epic FIX-3165).
/**
 * Real paths and containment, for the trust record's key and for keeping
 * discovered env files inside the folder a grant covers.
 */
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** The real path of `path`, or `path` made absolute when it isn't on disk. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Whether `path` is `root` or inside it. Read with `relative()`, so a separator
 * style or a trailing separator doesn't decide it, and a child named `..cache`
 * is inside. Both should be real paths.
 */
export function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
