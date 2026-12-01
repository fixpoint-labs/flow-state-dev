// FIX-2900, FIX-2997, FIX-3001; per-run object store: FIX-3010.
/**
 * How each {@link HarnessAccess} level reaches Codex: the one place this
 * package writes a sandbox option for a level. `codexAgent` hands it the level
 * its run was fed, the host's thread options and what the run resolved (where
 * it works, its own git dirs, its environment), and runs what it answers.
 *
 * - nothing fed: the host's thread options and client, exactly as they are.
 * - `read-only`: Codex's read-only sandbox, never asking, no network.
 * - `contained`: a permission profile of the run's own ({@link codexRunProfile}),
 *   never asking. It writes its folder and its own git dirs (so it can commit,
 *   fetch and push its branch), never /tmp, `$TMPDIR` or a directory the host
 *   added, and reaches GitHub only (github.com, its subdomains, and the
 *   `GH_HOST` its environment names), through Codex's network proxy. A host
 *   that turned network off (`networkAccessEnabled: false`) gets none. A
 *   host client config naming a sandbox of its own (`sandbox_mode`,
 *   `default_permissions`, `permissions`) gets no run.
 *
 *   What it can still write in the repository's git dir: the shared object
 *   store's loose objects (`objects/xx/`), so it can swap the content of one
 *   the person's repository already has. Landing re-hashes the objects the
 *   run's branch adds (`landRun`), not ones its base already reaches. Making
 *   the existing fan-out dirs read-only blocks the swap but also every new
 *   object (a real run's `git add` fails), so it isn't done; a per-run object
 *   store closes it.
 * - `full`: `danger-full-access`, never asking.
 */
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { basename, dirname, join } from "node:path";
import type { CodexClientOptions, CodexThreadOptions } from "./types";

/** What a level changes about one run: its thread options, and what its client is asked to add. */
export interface CodexAccessOptions {
  readonly thread: CodexThreadOptions | undefined;
  /** Config the client lays over its own, or `undefined` for the client as it is. */
  readonly client: Pick<CodexClientOptions, "config" | "configOverrides"> | undefined;
}

/** What a run resolved before its level is applied. */
export interface CodexRunPlace {
  /** Where the run works; the host process's own directory when unset. */
  readonly workingDirectory: string | undefined;
  /** The run's own git dirs, as its runner fed them (`checkoutGitDirs`). */
  readonly writableDirectories: readonly string[];
  /** The run's environment, for the GitHub host it names (`GH_HOST`). */
  readonly env: Readonly<Record<string, string | undefined>> | undefined;
}

/** The levels Codex holds with its own sandbox. */
export const CODEX_ACCESS: readonly HarnessAccess[] = ["read-only", "contained", "full"];

// FIX-2997.
/**
 * Why a run whose level asks its client for config gets no run: the host's
 * `resolveCodexClient` returned a client not built with that config.
 */
export const CODEX_CLIENT_IGNORED_ACCESS =
  "This run's level asks the Codex client for a permission profile of its own (its folder, its git dirs, GitHub only), and the host's `resolveCodexClient` returned a client not built with it. Build the client with `createDefaultResolveCodexClient(options)(ctx, overrides)`, passing what it is handed, or run at another level.";

/**
 * Why a run that asks its client for raw `--config` overrides (`runConfig`,
 * such as `codexHarness()`'s permission profile) gets no run: the host's
 * `resolveCodexClient` returned a client not built with them, so the run's
 * sandbox would be whatever the person's own Codex config says.
 */
export const CODEX_CLIENT_IGNORED_RUN_CONFIG =
  "This run asks the Codex client for its own config (a permission profile naming what it may write), and the host's `resolveCodexClient` returned a client not built with it. Build the client with `createDefaultResolveCodexClient(options)(ctx, overrides)`, passing what it is handed, or set `thread.sandboxMode`.";

/** Why a contained run gets no run: its host's client config names a sandbox of its own, which could stand beside the run's profile. */
export const CODEX_HOST_SANDBOX_CONFIG =
  "This run is contained, and the host's Codex client config sets its own sandbox (`sandbox_mode`, `default_permissions` or `permissions`), which a contained run's own permission profile must be the only source of. Drop those keys from `client.config` and `client.configOverrides`, or run at another level.";

/** The config keys that choose a Codex run's sandbox. */
const SANDBOX_KEYS = ["sandbox_mode", "default_permissions", "permissions"];

/**
 * The sandbox key a host's client options set, if any: in `config` (top-level
 * keys) or in a raw `--config` override (`key=` or `key.sub=`). A contained run
 * refuses one, so its profile is the only sandbox it is built with. A real
 * `codex exec` lets a profile win over `sandbox_mode` set in config either
 * side of it; this keeps that from being the only thing that holds.
 */
export function hostSandboxKey(client: Pick<CodexClientOptions, "config" | "configOverrides"> | undefined): string | undefined {
  const named = [
    ...Object.keys(client?.config ?? {}),
    ...(client?.configOverrides ?? []).map((override) => override.split("=", 1)[0]!.split(".", 1)[0]!.trim()),
  ];
  return named.find((key) => SANDBOX_KEYS.includes(key));
}

/** The permission profile each run is handed, by name. */
const RUN_PROFILE = "fsd_run";

/** What a {@link codexRunProfile} may reach: everything, nothing, or these domains only (through Codex's proxy). */
export type CodexRunNetwork = boolean | readonly string[];

/**
 * A run's Codex permission profile, as raw `--config` overrides. Raw, because
 * the SDK's `config` object turns nested keys into dotted ones, and a path is
 * not a key that survives that.
 *
 * It reads everything, and writes `checkout`, `writable` and, with `tmp`,
 * `/tmp` and `$TMPDIR`. Never the checkout's `.git` or `.codex` (what git and
 * Codex obey when the host or a later run works there), an object store's
 * `info` or `pack` (alternates would point the repository at objects of the
 * run's choosing; packs aren't re-hashed when read), or a worktree git dir's
 * `commondir`, `gitdir` or `config.worktree` (they point the host's git at a
 * config of the run's choosing).
 */
export function codexRunProfile(options: {
  readonly checkout: string;
  readonly writable: readonly string[];
  readonly tmp: boolean;
  readonly network: CodexRunNetwork;
}): string[] {
  const { checkout, writable, tmp, network } = options;
  const entries: Array<readonly [string, "read" | "write"]> = [[":root", "read"]];
  if (tmp) entries.push([":tmpdir", "write"], [":slash_tmp", "write"]);
  entries.push([checkout, "write"], [join(checkout, ".git"), "read"], [join(checkout, ".codex"), "read"]);
  for (const dir of writable) {
    entries.push([dir, "write"]);
    // An object store (`checkoutGitDirs` names it `objects`): its loose objects only.
    if (basename(dir) === "objects") entries.push([join(dir, "info"), "read"], [join(dir, "pack"), "read"]);
    // A worktree's own git dir: its index and HEAD, never where it finds the common dir, its checkout or its config.
    if (basename(dirname(dir)) === "worktrees") {
      for (const file of ["commondir", "gitdir", "config.worktree"]) entries.push([join(dir, file), "read"]);
    }
  }
  // JSON's string escapes are TOML basic-string escapes.
  const quote = (value: string) => JSON.stringify(value);
  const table = entries.map(([path, access]) => `${quote(path)}=${quote(access)}`).join(",");
  const lines = [`default_permissions="${RUN_PROFILE}"`, `permissions.${RUN_PROFILE}.filesystem={${table}}`];
  if (typeof network === "boolean") return [...lines, `permissions.${RUN_PROFILE}.network.enabled=${network}`];
  if (network.length === 0) return [...lines, `permissions.${RUN_PROFILE}.network={enabled=false}`];
  // A domain list is held by Codex's network proxy: the run's only route out, with a direct connection refused.
  const domains = network.map((domain) => `${quote(domain)}="allow"`).join(",");
  return [...lines, "features.network_proxy=true", `permissions.${RUN_PROFILE}.network={enabled=true,domains={${domains}}}`];
}

/** The domains a contained run may reach: GitHub's, and the GitHub host its environment names. */
function gitHubDomains(env: CodexRunPlace["env"]): string[] {
  const host = env?.GH_HOST?.trim().toLowerCase();
  const hosts = ["github.com", ...(host && host !== "github.com" && /^[a-z0-9.-]+$/.test(host) ? [host] : [])];
  return hosts.flatMap((name) => [name, `*.${name}`]);
}

/**
 * The thread options and client asks one run takes at `level`.
 *
 * @param level The level the run was fed; `undefined` for none.
 * @param thread The host's thread options.
 * @param run What the run resolved: where it works, its git dirs, its environment.
 */
export function codexAccessOptions(
  level: HarnessAccess | undefined,
  thread: CodexThreadOptions | undefined,
  run: CodexRunPlace = { workingDirectory: undefined, writableDirectories: [], env: undefined },
): CodexAccessOptions {
  switch (level) {
    case undefined:
      return { thread, client: undefined };
    case "read-only":
      return { thread: { ...thread, sandboxMode: "read-only", approvalPolicy: "never", networkAccessEnabled: false }, client: undefined };
    case "contained": {
      const { additionalDirectories: _wider, sandboxMode: _mode, networkAccessEnabled, ...rest } = thread ?? {};
      const configOverrides = codexRunProfile({
        checkout: run.workingDirectory ?? process.cwd(),
        writable: run.writableDirectories,
        tmp: false,
        network: networkAccessEnabled === false ? [] : gitHubDomains(run.env),
      });
      return { thread: { ...rest, approvalPolicy: "never" }, client: { configOverrides } };
    }
    case "full":
      return { thread: { ...thread, sandboxMode: "danger-full-access", approvalPolicy: "never" }, client: undefined };
  }
}
