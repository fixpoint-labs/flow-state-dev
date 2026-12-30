// FIX-3176 (epic FIX-3165).
/**
 * The settings scopes, and each app's data folder: where in the filesystem
 * the `.flow-state/` folder's readers look.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DATA_DIR, FLOW_STATE_DIR, flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import { principalFolder } from "@flow-state-dev/workspace/internal";
import type { SettingsScope, Where } from "./where";

/** The host OS user's own `~/.flow-state/`: the single-user scope, and where trust lives on any host. */
export function hostUserFolder(): string {
  return join(homedir(), FLOW_STATE_DIR);
}

/** The folder under `~/.flow-state/` that holds one folder per principal on a multi-principal host. */
const PRINCIPALS_DIR = "principals";

/**
 * The user scope, then `<workingRoot>/.flow-state/`, lowest first: a read
 * merges them in this order, so the folder wins.
 *
 * The user scope is `~/.flow-state/` on a single-user install, or the
 * principal's own folder, `~/.flow-state/principals/<tenant>/<org>/<user>/`,
 * when `principal` is given. `principal: null` reads no user scope.
 *
 * @throws Error on a `principals: "multi"` host when `principal` is omitted:
 *   one principal's read never falls back to the process's own folder (ER-11).
 */
export function resolveScopes(where: Where): { path: string; scope: SettingsScope }[] {
  const folder = { path: join(where.workingRoot, FLOW_STATE_DIR), scope: "folder" as const };
  if (where.principal === null) return [folder];
  if (where.principal === undefined) {
    if (where.principals === "multi") {
      throw new Error(
        `A host that serves more than one principal read ${folder.path} with no principal. ` +
          `Pass the request's verified principal, or \`principal: null\` for no user scope.`,
      );
    }
    return [{ path: hostUserFolder(), scope: "user" }, folder];
  }
  return [{ path: principalFolder(join(hostUserFolder(), PRINCIPALS_DIR), where.principal), scope: "user" }, folder];
}

/** What a start over `workingRoot` reads: no user scope on a host that serves many, whose start is nobody's. */
export function startWhere(workingRoot: string, principals: Where["principals"]): Where {
  return principals === "multi" ? { workingRoot, principal: null, principals } : { workingRoot };
}

/** One scope's folder, from {@link resolveScopes}; `undefined` when the read has no user scope. */
export function scopeFolderOf(where: Where, scope: SettingsScope): string | undefined {
  return resolveScopes(where).find((entry) => entry.scope === scope)?.path;
}

/**
 * `<workingRoot>/.flow-state/data/<app>/`, created: one app's data root. A
 * root only; paths under it are the workspace encoders' (ER-9). Creating
 * `data/` writes its `.gitignore` of `*`, so nothing under it is committed
 * by accident (ER-2: a convenience, not the guard).
 *
 * @throws Error when `app` is not a legal segment name.
 */
export function dataDir(workingRoot: string, app: string): string {
  const path = flowStateDataPath(workingRoot, app);
  dataFolder(workingRoot);
  mkdirSync(path, { recursive: true });
  return path;
}

/**
 * `<workingRoot>/.flow-state/data/`, created with its `.gitignore` of `*`: the folder every app's
 * data root, and the host's own staging, sit in.
 */
export function dataFolder(workingRoot: string): string {
  const data = join(workingRoot, FLOW_STATE_DIR, DATA_DIR);
  const ignore = join(data, ".gitignore");
  mkdirSync(data, { recursive: true });
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
  return data;
}
