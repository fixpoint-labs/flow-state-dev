/**
 * The seam between this package and `@openai/codex-sdk`, and the version gate
 * that decides whether the installed SDK may be used at all.
 *
 * Two moments, deliberately separate:
 *
 * - **When the block is built** (synchronous): read the installed SDK's version
 *   and refuse one outside the tested range (core's SDK gate). A refusal here is a configuration
 *   error a host sees at wiring time rather than mid-run (decision 1).
 * - **On the first run** (asynchronous): lazily `import()` the SDK and
 *   construct its client. The SDK is an optional peer, so importing this
 *   package on a host that never runs Codex must not fail.
 *
 * Tests inject a scripted client through their own resolver and never touch the
 * real SDK — the shape `claude-code/sdk/sdk-client.ts` already uses.
 */
import { CodexSdkNotInstalledError } from "./errors";
import { withoutDirectApiKeys } from "@flow-state-dev/core/harness";
import { deepMerge, errorText } from "@flow-state-dev/core/helpers";
import { readInstalledSdkVersion, type InstalledSdkVersion } from "@flow-state-dev/core/internal";
import type {
  CodexClientOptions,
  CodexRunClientOptions,
  ResolveCodexClient,
  ResolvedCodexClient,
} from "./types";

/** The SDK module path. A variable so bundlers don't eagerly resolve it. */
const SDK_MODULE = "@openai/codex-sdk";

/** How the resolver loads the SDK module. Overridable so the absent-SDK path is testable. */
export type CodexSdkImporter = () => Promise<{ Codex?: unknown }>;

const defaultImporter: CodexSdkImporter = () =>
  import(/* @vite-ignore */ SDK_MODULE) as Promise<{ Codex?: unknown }>;

/**
 * Which `@openai/codex-sdk` is installed beside this package, read the way core's
 * SDK gate reads every harness's (`readInstalledSdkVersion`).
 */
export function readInstalledCodexSdkVersion(): InstalledSdkVersion {
  return readInstalledSdkVersion(SDK_MODULE, import.meta.url);
}

/**
 * Build a resolver that loads the SDK via `importSdk` and constructs its client
 * with `given`, and a run's own `configOverrides` and `env` after the client's.
 * Each call constructs a client of its own, so one run's overrides never reach
 * another's. Throws {@link CodexSdkNotInstalledError} when the module
 * cannot be loaded or does not export `Codex`.
 *
 * Exported mainly so a test can supply an importer that rejects; production
 * uses the default the block installs for itself.
 */
export function createDefaultResolveCodexClient(
  given: CodexClientOptions = {},
  importSdk: CodexSdkImporter = defaultImporter,
): ResolveCodexClient {
  return async (_ctx, overrides): Promise<ResolvedCodexClient> => {
    let mod: { Codex?: unknown };
    try {
      mod = await importSdk();
    } catch (err) {
      // `String(err)` rather than `err.message`: an import can reject with
      // something that is not an `Error`, and the install hint reading
      // "undefined" would waste the one message a host gets here.
      throw new CodexSdkNotInstalledError(undefined, {
        cause: errorText(err),
      });
    }
    if (typeof mod.Codex !== "function") {
      throw new CodexSdkNotInstalledError(
        "`@openai/codex-sdk` was found but does not export a `Codex` class.",
      );
    }
    const Ctor = mod.Codex as new (options?: CodexClientOptions) => ResolvedCodexClient;
    // Codex runs on its own sign-in or key: no key for direct model calls gets past here.
    const clientOptions: CodexClientOptions = { ...given, env: withoutDirectApiKeys({ ...(given.env ?? (process.env as Record<string, string>)), ...overrides?.env }) };
    // FIX-2997: a level's config goes over the host's, key by key, so the host's other settings stay.
    if (overrides?.config === undefined && overrides?.configOverrides === undefined) return new Ctor(clientOptions);
    // Raw `configOverrides` are passed after `config` and win, so the level's keys go last there too,
    // and the run's own raw overrides after those.
    const client = new Ctor({
      ...clientOptions,
      ...(overrides.config === undefined ? {} : { config: deepMerge(clientOptions.config ?? {}, overrides.config) }),
      configOverrides: [
        ...(clientOptions.configOverrides ?? []),
        ...(overrides.config === undefined ? [] : dottedOverrides(overrides.config)),
        ...(overrides.configOverrides ?? []),
      ],
    });
    builtWithConfig.set(client, overrides);
    return client;
  };
}

// FIX-2997.
/** `config` as `key.path=value` overrides, one per leaf, written as the SDK writes its own `config`. */
export function dottedOverrides(config: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(config).flatMap(([key, value]) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? dottedOverrides(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}=${tomlValue(value)}`],
  );
}

/** A setting as TOML. A JSON string, number and boolean already are; a table isn't. */
function tomlValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(tomlValue).join(", ")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const fields = Object.entries(value).filter(([, field]) => field !== undefined);
  return `{${fields.map(([key, field]) => `${/^[\w-]+$/.test(key) ? key : JSON.stringify(key)} = ${tomlValue(field)}`).join(", ")}}`;
}

/** Each client this module's resolver built with a run's asks, and those asks. */
const builtWithConfig = new WeakMap<object, CodexRunClientOptions>();

/**
 * Whether `client` was built by {@link createDefaultResolveCodexClient} with
 * `asked` (a level's config, or a run's own raw overrides) laid over its own.
 * A run whose level asks its client for config, or that asks raw overrides,
 * runs only on such a client: a host resolver that builds its own client, or
 * drops the config, gets no run rather than a sandbox wider than its level.
 */
export function clientAppliesConfig(client: object, asked: CodexRunClientOptions): boolean {
  return builtWithConfig.get(client) === asked;
}

