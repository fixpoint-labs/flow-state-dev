// FIX-3176 (epic FIX-3165).
/**
 * Real paths and containment, for the trust record's key and for keeping
 * discovered env files inside the folder a grant covers.
 */
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** The real path of `path`, or `path` made absolute when it isn't on disk. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The real path of `path`, or, when it isn't on disk, its nearest existing
 * ancestor's real path with the rest joined on: a link in a parent counts even
 * before the folder under it is made.
 *
 * @throws Error naming `path`, or the ancestor, that is there but doesn't resolve (a dangling link, a loop).
 */
export function realOfNearest(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    if (lstatSync(absolute, { throwIfNoEntry: false }) !== undefined) throw new Error(`${absolute} is a link that doesn't resolve`);
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(realOfNearest(parent), basename(absolute));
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
