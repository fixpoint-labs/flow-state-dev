/**
 * Ask Claude Code which models it offers, with no turn (`./idle-query`, as
 * `./account-probe` does), then `supportedModels()`. Hand it the run's
 * environment.
 *
 * Each model comes back under the id the SDK resolves it to, never an alias:
 * `sonnet` and the "default" row name whatever they point at today, and a host
 * that stores the id keeps that model after the alias moves on. A model that
 * reports effort levels lists one variant per level (`{ params: { effort } }`),
 * the shape a harness's model check reads a selection's params against.
 */
import type { HarnessModelInfo, HarnessModelList } from "@flow-state-dev/core/harness";
import type { ClaudeCodeEffort } from "./types";
import { applyClaudeCodeAuthPreference, type ClaudeCodeAuthPreference } from "./auth-preference";
import { runIdleQuery } from "./idle-query";
import type { ClaudeCodeSdkImporter } from "./sdk-client";

/** Options for {@link listClaudeCodeModels}. */
export interface ListClaudeCodeModelsOptions {
  /** The environment Claude Code is started with. Pass the one the run gets. */
  env: Record<string, string>;
  /** How long to wait for Claude Code's answer. Default 10 000 ms. */
  timeoutMs?: number;
  /** How the SDK module is loaded. A seam for tests; the default imports the installed SDK. */
  importSdk?: ClaudeCodeSdkImporter;
  /** Stops the list: Claude Code is closed and the list is `failed`, without waiting out `timeoutMs`. */
  signal?: AbortSignal;
  /**
   * The host's `FSD_CLAUDE_CODE_AUTH` for when the server leaves it unset; an
   * explicit value in the server's environment always wins. Default `api-key`.
   */
  defaultAuth?: ClaudeCodeAuthPreference;
}

/** A row of the SDK's `supportedModels()`, as far as this reads it. */
interface SdkModelEntry {
  value?: unknown;
  resolvedModel?: unknown;
  displayName?: unknown;
  description?: unknown;
  supportsEffort?: unknown;
  supportedEffortLevels?: unknown;
}

/** One way Claude Code runs a listed model: at an effort level it reports for it. Hand `params` as the selection's. */
export interface ClaudeCodeModelVariant {
  params: { effort: ClaudeCodeEffort };
  /** `effort <level>`. */
  label: string;
}

/** A listed model, with its effort levels as variants when the SDK reports any. */
export type ClaudeCodeModelInfo = HarnessModelInfo & { variants?: ClaudeCodeModelVariant[] };

/** The part of the SDK's query handle the list uses. */
interface ModelQuery {
  supportedModels(): Promise<SdkModelEntry[]>;
  close?: () => void;
}

/** The value Claude Code gives the row for "whatever the default is". */
const DEFAULT_ROW = "default";

/**
 * Ask Claude Code for its models, without a model turn.
 *
 * @param options The environment to start Claude Code with, and how long to wait.
 * @returns `models`, or `failed` with a reason. Never throws.
 */
export async function listClaudeCodeModels(options: ListClaudeCodeModelsOptions): Promise<HarnessModelList<ClaudeCodeModelInfo>> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  // `FSD_CLAUDE_CODE_AUTH` applies, so the list is the one a run would see.
  const env = await applyClaudeCodeAuthPreference(options.env, {
    ...(options.importSdk === undefined ? {} : { importSdk: options.importSdk }),
    ...(options.defaultAuth === undefined ? {} : { defaultPreference: options.defaultAuth }),
  });
  const asked = await runIdleQuery<ModelQuery, SdkModelEntry[]>(
    { env, timeoutMs, importSdk: options.importSdk, ...(options.signal === undefined ? {} : { signal: options.signal }) },
    (handle) => handle.supportedModels(),
  );
  if (asked.status === "sdk-missing") return { status: "failed", reason: asked.reason };
  if (asked.status === "timeout" && options.signal?.aborted === true) return { status: "failed", reason: "The model list was stopped before Claude Code answered" };
  if (asked.status === "timeout") return { status: "failed", reason: `Claude Code did not list its models within ${timeoutMs} ms` };
  if (asked.status === "error") return { status: "failed", reason: `Claude Code could not be asked for its models: ${asked.reason}` };
  const models = toModels(Array.isArray(asked.value) ? asked.value : []);
  if (models.length === 0) return { status: "failed", reason: "Claude Code listed no models" };
  return { status: "models", models };
}

/**
 * The SDK's rows as models: each under its resolved id, one per id, the
 * default first. A named row's label wins over the default row's ("Default
 * (recommended)" names no model). A row with no id to pin is dropped: one the
 * SDK doesn't resolve whose value is an alias (the default row included), since
 * a stored alias would follow Claude Code to another model. Each model's
 * effort levels are its own row's, else the default row's, unless its own row
 * says it takes no effort.
 */
function toModels(rows: readonly SdkModelEntry[]): ClaudeCodeModelInfo[] {
  const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
  const byId = new Map<string, ClaudeCodeModelInfo>();
  let defaultId: string | undefined;
  const takesNoEffort = new Set<string>();
  for (const row of rows) {
    const value = text(row.value);
    const resolved = text(row.resolvedModel);
    if (value === DEFAULT_ROW) {
      defaultId ??= resolved;
      continue;
    }
    const id = resolved ?? (value !== undefined && !isAlias(value) ? value : undefined);
    if (id === undefined || byId.has(id)) continue;
    const description = text(row.description);
    if (row.supportsEffort === false) takesNoEffort.add(id);
    byId.set(id, { id, label: text(row.displayName) ?? id, ...(description === undefined ? {} : { description }), isDefault: false, ...effortVariants(row) });
  }
  if (defaultId !== undefined) {
    const row = rows.find((r) => text(r.value) === DEFAULT_ROW);
    const named = byId.get(defaultId);
    byId.delete(defaultId);
    const description = text(row?.description);
    const first: ClaudeCodeModelInfo = named
      ? { ...(takesNoEffort.has(defaultId) ? {} : effortVariants(row ?? {})), ...named, isDefault: true }
      : { id: defaultId, label: defaultId, ...(description === undefined ? {} : { description }), isDefault: true, ...effortVariants(row ?? {}) };
    return [first, ...byId.values()];
  }
  return [...byId.values()];
}

/**
 * A row's effort levels as `{ variants }`, one per level the SDK reports;
 * nothing for a row that reports none or says it takes no effort, so a
 * selection naming an effort for it fails the model check.
 */
function effortVariants(entry: SdkModelEntry): { variants?: ClaudeCodeModelVariant[] } {
  if (entry.supportsEffort === false || !Array.isArray(entry.supportedEffortLevels)) return {};
  const levels = [...new Set(entry.supportedEffortLevels.filter((level): level is ClaudeCodeEffort => typeof level === "string" && level !== ""))];
  return levels.length === 0 ? {} : { variants: levels.map((effort) => ({ params: { effort }, label: `effort ${effort}` })) };
}

/**
 * Whether `value` is one of Claude Code's model aliases (`sonnet`, `opus[1m]`,
 * `opusplan`): a bare word, with an optional bracketed variant. A model id has
 * a hyphen or a dot in it (`claude-sonnet-5`, `us.anthropic.claude-...`).
 */
function isAlias(value: string): boolean {
  return /^[a-z]+(\[[^\]]*\])?$/i.test(value);
}
