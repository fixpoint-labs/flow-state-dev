/**
 * Where a file sits in a workforce folder, read off its path.
 *
 * The shared walk hands each slot's reader one file, by its path under the
 * root it was found in (`workforce/teams/eng/workers/lead/WORKER.md`). Every
 * reader here asks the same questions of that path — which team, which worker,
 * what is below the level — so the answer is read once, here.
 *
 * Pure: no `node:fs`.
 */
import type { SlotFile } from "@flow-state-dev/core";
import { WORKERS_LEVEL } from "./resource-convention";

/** The folder the convention lives in, under every root the walk reads. */
export const WORKFORCE_FOLDER = "workforce";

/** The four levels a worker, document, skill or package may sit at, as a glob alternation. */
export const LEVELS = `{org,teams/*,org/${WORKERS_LEVEL}/*,teams/*/${WORKERS_LEVEL}/*}`;

/** A file's place in the tree. */
export interface TreePlace {
  /** Which root it was found in (its scope, and its plugin if any): what a worker's skills and packages are matched by. */
  readonly root: string;
  /** Its team, for anything under `teams/<team>/`. */
  readonly team?: string;
  /** Its worker's folder name, for anything under a `workers/<worker>/` level. */
  readonly worker?: string;
  /** The level, relative to the workforce folder: `org`, `teams/eng`, `teams/eng/workers/lead`. */
  readonly level: string;
  /** The path's segments below the level. */
  readonly rest: readonly string[];
  /** The path relative to the workforce folder, as every report names it. */
  readonly at: string;
}

/** The root a file was found in, as a key: two files share one when they are in the same scope's folder, or the same plugin. */
const rootKey = (file: Pick<SlotFile, "scope" | "plugin">): string => `${file.scope}:${file.plugin ?? ""}`;

/** The plugin a root key (`placeOf`'s `root`) names, or `undefined` for a scope's own folder or a root a host filled in code. */
export function pluginOfRoot(root: string): string | undefined {
  return /^(?:user|folder):(.+)$/.exec(root)?.[1];
}

/** Where `file`, one a workforce slot's pattern matched, sits. */
export function placeOf(file: Pick<SlotFile, "path" | "scope" | "plugin">): TreePlace {
  const segments = file.path.split("/").slice(1);
  let at = segments[0] === "org" ? 1 : 2;
  const team = segments[0] === "teams" ? segments[1] : undefined;
  let worker: string | undefined;
  if (segments[at] === WORKERS_LEVEL && segments.length > at + 2) {
    worker = segments[at + 1];
    at += 2;
  }
  return {
    root: rootKey(file),
    ...(team !== undefined ? { team } : {}),
    ...(worker !== undefined ? { worker } : {}),
    level: segments.slice(0, at).join("/"),
    rest: segments.slice(at),
    at: segments.join("/"),
  };
}
