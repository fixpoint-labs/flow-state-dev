/**
 * `claudeCodeStateRemover`: the removal hook that takes what Claude Code kept
 * for a worktree when the workspace host removes it (`onRemoved` on
 * `localWorkspaceHost`).
 *
 * Claude Code keeps a session's transcripts in a project folder under its
 * config directory (`~/.claude/projects/<name>`), where `<name>` is the
 * working directory with every character but letters and digits turned to
 * `-`, cut at 200 characters with a short hash after a long one. Two paths can
 * share a name (`/a/b` and `/a-b`), so the name only finds the folder. It is
 * deleted only when every transcript in it names the removed path, or a
 * directory inside it, as its working directory; a folder that also holds
 * another path's transcripts, or none that say, is named as left behind.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import type { LeftBehind, WorktreeRemovalHook } from "@flow-state-dev/workspace";

/** Where Claude Code cuts a long project folder name, before its hash. */
const NAME_LIMIT = 200;

/** Options for {@link claudeCodeStateRemover}. */
export interface ClaudeCodeStateRemoverOptions {
  /**
   * The environment Claude Code's runs get (`claudeCodeAgent({ env })`): their
   * state is under its `CLAUDE_CONFIG_DIR`, or `.claude` in its `HOME`.
   * Default: this process's environment, which is what a run with no `env`,
   * or one built with `harnessEnv`, sees those as.
   */
  env?: Record<string, string | undefined>;
}

/**
 * A removal hook that deletes Claude Code's project folder for a removed
 * worktree's path, when its transcripts prove it is that path's alone.
 *
 * @example
 *   localWorkspaceHost({ root, remotes, source, onRemoved: [claudeCodeStateRemover({ env })] });
 */
export function claudeCodeStateRemover(options: ClaudeCodeStateRemoverOptions = {}): WorktreeRemovalHook {
  return async ({ cwd }) => {
    const env = options.env ?? process.env;
    const config = env.CLAUDE_CONFIG_DIR ?? join(env.HOME ?? homedir(), ".claude");
    const projects = join(config, "projects");
    if (!existsSync(projects)) return [];
    const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
    const candidates =
      name.length <= NAME_LIMIT
        ? existsSync(join(projects, name)) ? [name] : []
        : readdirSync(projects).filter((entry) => entry.startsWith(`${name.slice(0, NAME_LIMIT)}-`));
    const left: LeftBehind[] = [];
    for (const candidate of candidates) {
      const folder = join(projects, candidate);
      let cwds: Set<string>;
      try {
        cwds = workingDirectories(folder);
      } catch (error) {
        left.push({ path: folder, reason: `Claude Code's project folder for ${cwd} could not be read: ${(error as Error).message}` });
        continue;
      }
      const ours = (dir: string) => dir === cwd || dir.startsWith(`${cwd}${sep}`);
      if (cwds.size > 0 && ![...cwds].some(ours)) continue; // another path's folder, which only shares the name
      if (cwds.size === 0 || ![...cwds].every(ours)) {
        left.push({
          path: folder,
          reason:
            cwds.size === 0
              ? `Claude Code's project folder for ${cwd} holds no transcript that names its working directory, so it can't be told apart from another path's`
              : `Claude Code's project folder for ${cwd} also holds another path's transcripts`,
        });
        continue;
      }
      try {
        rmSync(folder, { recursive: true, force: true });
      } catch (error) {
        left.push({ path: folder, reason: `Claude Code's project folder could not be deleted: ${(error as Error).message}` });
      }
    }
    return left;
  };
}

/** Every `cwd` the transcripts under `folder` record, subagents' included. */
function workingDirectories(folder: string): Set<string> {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith(".jsonl")) {
        for (const line of readFileSync(path, "utf8").split("\n")) {
          if (!line.includes('"cwd"')) continue;
          try {
            const cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
            if (typeof cwd === "string") found.add(cwd);
          } catch {
            // A line cut by a crash says nothing.
          }
        }
      }
    }
  };
  walk(folder);
  return found;
}
