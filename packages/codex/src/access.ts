// FIX-2900, FIX-2997.
/**
 * How each {@link HarnessAccess} level reaches Codex: the one place this
 * package writes a sandbox option for a level. `codexAgent` hands it the level
 * its run was fed and the host's thread options, and runs what it answers.
 *
 * - nothing fed: the host's thread options and client, exactly as they are.
 * - `read-only`: Codex's read-only sandbox, never asking, no network.
 * - `contained`: `workspace-write`, never asking, and no directory the host
 *   added (`additionalDirectories`). `workspace-write` also grants /tmp and
 *   `$TMPDIR` by default, so the client is asked to keep both out
 *   (`sandbox_workspace_write.exclude_slash_tmp`, `exclude_tmpdir_env_var`).
 *   Network stays as the host set it. Codex can't commit under it: the git
 *   directory is outside the folder, so a host commits for the run.
 * - `full`: `danger-full-access`, never asking.
 */
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { CodexClientOptions, CodexThreadOptions } from "./types";

/** What a level changes about one run: its thread options, and what its client is asked to add. */
export interface CodexAccessOptions {
  readonly thread: CodexThreadOptions | undefined;
  /** Config the client lays over its own, or `undefined` for the client as it is. */
  readonly client: Pick<CodexClientOptions, "config"> | undefined;
}

/** The levels Codex holds with its own sandbox. */
export const CODEX_ACCESS: readonly HarnessAccess[] = ["read-only", "contained", "full"];

// FIX-2997.
/**
 * Why a run whose level asks its client for config gets no run: the host's
 * `resolveCodexClient` returned a client not built with that config.
 */
export const CODEX_CLIENT_IGNORED_ACCESS =
  "This run's level asks the Codex client to keep /tmp and $TMPDIR out of its writable set, and the host's `resolveCodexClient` returned a client not built with that config. Build the client with `createDefaultResolveCodexClient(options)(ctx, overrides)`, passing the config it is handed, or run at another level.";

/**
 * Why a run that asks its client for raw `--config` overrides (`runConfig`,
 * such as `codexHarness()`'s permission profile) gets no run: the host's
 * `resolveCodexClient` returned a client not built with them, so the run's
 * sandbox would be whatever the person's own Codex config says.
 */
export const CODEX_CLIENT_IGNORED_RUN_CONFIG =
  "This run asks the Codex client for its own config (a permission profile naming what it may write), and the host's `resolveCodexClient` returned a client not built with it. Build the client with `createDefaultResolveCodexClient(options)(ctx, overrides)`, passing what it is handed, or set `thread.sandboxMode`.";

/** The client config a contained run asks for: /tmp and `$TMPDIR` out of `workspace-write`'s writable set. */
const CONTAINED_CLIENT = {
  config: { sandbox_workspace_write: { exclude_slash_tmp: true, exclude_tmpdir_env_var: true } },
} as const satisfies Pick<CodexClientOptions, "config">;

/**
 * The thread options and client asks one run takes at `level`.
 *
 * @param level The level the run was fed; `undefined` for none.
 * @param thread The host's thread options.
 */
export function codexAccessOptions(level: HarnessAccess | undefined, thread: CodexThreadOptions | undefined): CodexAccessOptions {
  switch (level) {
    case undefined:
      return { thread, client: undefined };
    case "read-only":
      return { thread: { ...thread, sandboxMode: "read-only", approvalPolicy: "never", networkAccessEnabled: false }, client: undefined };
    case "contained": {
      const { additionalDirectories: _wider, ...rest } = thread ?? {};
      return { thread: { ...rest, sandboxMode: "workspace-write", approvalPolicy: "never" }, client: CONTAINED_CLIENT };
    }
    case "full":
      return { thread: { ...thread, sandboxMode: "danger-full-access", approvalPolicy: "never" }, client: undefined };
  }
}
