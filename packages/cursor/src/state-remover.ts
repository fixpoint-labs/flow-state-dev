/**
 * `cursorStateRemover`: the removal hook that takes what Cursor kept for a
 * worktree when the workspace host removes it (`onRemoved` on
 * `localWorkspaceHost`).
 *
 * Cursor's SDK keeps each working directory's agents in a store named by a
 * hash of the exact path it was handed (`getDefaultSdkStateRoot`), beside a
 * transcript folder per agent, all under `~/.cursor/projects/<flattened
 * path>`. That project folder's name is shared by every path that flattens
 * the same (`/a/b` and `/a-b`), so the remover never deletes it whole: it
 * deletes the store the SDK names for this path, the transcripts of the
 * agents in that store, and the project folder only once nothing is left in
 * it. A deep path reached Cursor through a short link (`./workspace-alias`):
 * that link's store goes too, and the link, when it still points here.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readlinkSync, rmdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { LeftBehind, WorktreeRemovalHook } from "@flow-state-dev/workspace";
import { cursorShortLink } from "./workspace-alias";

/** The SDK module path. A variable so bundlers don't eagerly resolve it. */
const SDK_MODULE = "@cursor/sdk";

/** Options for {@link cursorStateRemover}. */
export interface CursorStateRemoverOptions {
  /**
   * The environment Cursor's runs get (`cursorAgent({ env })`): their state is
   * under its `HOME`. Default: this process's environment, which is what a
   * run with no `env`, or one built with `harnessEnv`, sees `HOME` as.
   */
  env?: Record<string, string | undefined>;
  /** How the SDK is loaded. Default: `import("@cursor/sdk")`. For tests. */
  importSdk?: () => Promise<{ getDefaultSdkStateRoot?: unknown }>;
}

/**
 * A removal hook that deletes Cursor's state for a removed worktree's path,
 * and only that path's: the store the SDK itself names for it, the
 * transcripts of that store's agents, and the short link a deep path used.
 * What it can't delete it names as left behind.
 *
 * @example
 *   localWorkspaceHost({ root, remotes, source, onRemoved: [cursorStateRemover({ env })] });
 */
export function cursorStateRemover(options: CursorStateRemoverOptions = {}): WorktreeRemovalHook {
  const importSdk = options.importSdk ?? (() => import(/* @vite-ignore */ SDK_MODULE) as Promise<{ getDefaultSdkStateRoot?: unknown }>);
  return async ({ cwd }) => {
    const home = (options.env ?? process.env).HOME ?? homedir();
    const projects = join(home, ".cursor", "projects");
    const link = await cursorShortLink(cwd);
    const left: LeftBehind[] = [];
    if (existsSync(projects)) {
      let stateRoot: ((workspace: string) => string) | undefined;
      try {
        const sdk = await importSdk();
        if (typeof sdk.getDefaultSdkStateRoot !== "function") throw new Error("it exports no getDefaultSdkStateRoot");
        stateRoot = sdk.getDefaultSdkStateRoot as (workspace: string) => string;
      } catch (error) {
        // The link needs no SDK to go, so the removal still takes it below.
        left.push({ path: projects, reason: `Cursor's SDK could not be loaded to name the store it kept for ${cwd}: ${(error as Error).message}` });
      }
      for (const workspace of stateRoot === undefined ? [] : link === undefined ? [cwd] : [cwd, link]) {
        // The SDK answers under this process's home; a run's own `HOME` holds the same path below it.
        const named = stateRoot!(workspace);
        const below = relative(homedir(), named);
        const store = below.startsWith("..") || isAbsolute(below) ? named : join(home, below);
        left.push(...removeStore(store));
      }
    }
    if (link !== undefined) left.push(...removeLink(link, cwd));
    return left;
  };
}

/** Delete one store, its agents' transcripts, and the folders that held them once empty. */
function removeStore(store: string): LeftBehind[] {
  if (!existsSync(store)) return [];
  const project = dirname(dirname(store));
  const transcripts = join(project, "agent-transcripts");
  // The store names each agent's folder by a hash of its id; a transcript folder is named by the id itself.
  const agents = new Set(existsSync(join(store, "agents")) ? readdirSync(join(store, "agents")) : []);
  const left: LeftBehind[] = [];
  const take = (path: string) => {
    try {
      rmSync(path, { recursive: true, force: true });
    } catch (error) {
      left.push({ path, reason: `Cursor's state could not be deleted: ${(error as Error).message}` });
    }
  };
  if (existsSync(transcripts)) {
    for (const id of readdirSync(transcripts)) {
      if (agents.has(`agent-${createHash("sha256").update(id).digest("hex")}`)) take(join(transcripts, id));
    }
  }
  take(store);
  for (const folder of [dirname(store), transcripts, project]) removeIfEmpty(folder);
  return left;
}

/** Delete the short link, when it still points at `cwd`; one pointing elsewhere is another path's. */
function removeLink(link: string, cwd: string): LeftBehind[] {
  try {
    if (!lstatSync(link).isSymbolicLink() || resolve(readlinkSync(link)) !== resolve(cwd)) return [];
    rmSync(link);
    return [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    return [{ path: link, reason: `the short link Cursor reached ${cwd} through could not be deleted: ${(error as Error).message}` }];
  }
}

/** Remove a directory only when nothing is in it. */
function removeIfEmpty(dir: string): void {
  try {
    if (readdirSync(dir).length === 0) rmdirSync(dir);
  } catch {
    // Gone already, or not ours to tidy.
  }
}
