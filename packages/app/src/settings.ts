// FIX-3176 (epic FIX-3165).
/**
 * `kitSettings`: an app's settings are its kit's `config`, kept in
 * `.flow-state/settings.json` under the kit's name.
 *
 * A read merges the user scope's file, then the folder's over it, and checks
 * the result with the kit's schema. On a folder the operator hasn't trusted,
 * every field marked `trustedOnly` is left out of the folder's value first, so
 * it keeps the user file's value or the schema's default (A1).
 *
 * A folder's `settings.json` that is a link is neither read nor written: its
 * target may be the user's own file, whose values would otherwise be read as
 * the folder's, and copied into the repository by a folder write.
 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import { SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { deepMerge, isUnsafeObjectKey } from "@flow-state-dev/core/helpers";
import { atomicWriteFile } from "@flow-state-dev/engine/host";
import { acquireLock, releaseLock, type LockBounds } from "@flow-state-dev/workspace";
import { resolveScopes, scopeFolderOf } from "./scopes";
import { withoutTrustedOnly } from "./trusted-only";
import { isKitConfirmed, type ReadFrom, type SettingsScope } from "./where";

/** A settings file that doesn't read, or a value that doesn't validate: every problem, each with its file. */
export class SettingsError extends Error {
  constructor(readonly problems: readonly { readonly file: string; readonly message: string }[]) {
    super(`Settings are not valid:\n${problems.map((p) => `  - ${p.file}: ${p.message}`).join("\n")}`);
    this.name = "SettingsError";
  }
}

/** A kit's settings, read and written by scope. */
export interface KitSettings<C extends z.ZodTypeAny> {
  /**
   * The user file's value, then the folder's over it, validated. Unless the trust confirms this kit's
   * settings key (`from.trust.confirmed[key] === true`, from `resolveTrust`), every `trustedOnly`
   * field keeps the user file's value or the default, never the folder's.
   *
   * @throws SettingsError naming each file and problem.
   */
  read(from: ReadFrom): Promise<z.output<C>>;
  /** One scope's own value, unmerged and unchecked, for a screen that edits it; the folder's is shown untrusted too, unless its file is a link. */
  readScope(from: ReadFrom, scope: SettingsScope): Promise<z.input<C> | undefined>;
  /**
   * Validate, then replace that key in that scope's file atomically; other keys kept. Never records trust.
   *
   * @throws Error naming the folder for a `"folder"` write to an untrusted folder.
   * @throws Error naming the file for a `"folder"` write to a `settings.json` that is a link; the link is left as it is.
   * @throws SettingsError when `value` doesn't validate; nothing is written.
   */
  write(from: ReadFrom, scope: SettingsScope, value: z.input<C>): Promise<void>;
}

/** A settings write is one small file: waited on briefly. */
const SETTINGS_LOCK_BOUNDS: LockBounds = { waitMs: 10_000, pollMs: 25, staleAfterMs: 30_000 };

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The whole `settings.json` in `folder`; `{}` when there is none. @throws SettingsError when it isn't a JSON object. */
export function readSettingsFile(folder: string): Json {
  const file = join(folder, SETTINGS_FILE);
  if (!existsSync(file)) return {};
  let raw: unknown;
  try {
    // A `__proto__`, `constructor` or `prototype` key is dropped as the file is parsed, so no
    // later copy or merge can turn it into an inherited value a schema reads as set.
    raw = JSON.parse(readFileSync(file, "utf8"), (key, value: unknown) => (isUnsafeObjectKey(key) ? undefined : value));
  } catch (error) {
    throw new SettingsError([{ file, message: `it is not JSON: ${(error as Error).message}` }]);
  }
  if (!isObject(raw)) throw new SettingsError([{ file, message: "it is not a JSON object" }]);
  return raw;
}

/**
 * Whether `settings.json` in `folder` is itself a link. Only the leaf counts: a
 * linked `.flow-state/` folder moves the file and its records together.
 */
export function settingsFileIsLink(folder: string): boolean {
  return lstatSync(join(folder, SETTINGS_FILE), { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

/** `settings.json`'s text in `folder`, as on disk; `null` when there is none. */
export function readSettingsText(folder: string): string | null {
  const file = join(folder, SETTINGS_FILE);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

/**
 * Under the settings writer's lock, read `settings.json`'s text in `folder` and
 * hand it to `replace`; write back what it returns atomically (`null` removes
 * the file), or nothing when it returns `undefined`. Unchecked: for putting
 * back text a start read before, never for a new value ({@link KitSettings.write}).
 */
export async function replaceSettingsText(folder: string, replace: (current: string | null) => string | null | undefined | Promise<string | null | undefined>): Promise<void> {
  const file = join(folder, SETTINGS_FILE);
  await mkdir(folder, { recursive: true });
  const lease = await acquireLock(`${file}.lock`, SETTINGS_LOCK_BOUNDS, { owner: "kitSettings", what: file });
  try {
    const next = await replace(readSettingsText(folder));
    if (next === null) await rm(file, { force: true });
    else if (next !== undefined) await atomicWriteFile(file, next);
  } finally {
    releaseLock(lease);
  }
}

/** The value at a dotted path's parts in `root`; `undefined` when any part is missing. */
export function getAt(root: Json, path: readonly string[]): unknown {
  let at: unknown = root;
  for (const part of path) at = isObject(at) ? at[part] : undefined;
  return at;
}

function setAt(root: Json, path: readonly string[], value: unknown): Json {
  const [head, ...rest] = path as [string, ...string[]];
  const next = { ...root };
  next[head] = rest.length === 0 ? value : setAt(isObject(root[head]) ? root[head] : {}, rest, value);
  return next;
}

/**
 * A kit's settings: its `config` schema, at `settings.json` → `key` (default
 * `kit.kitName`; `"plugins.<name>"` for a plugin's, a dotted path).
 */
export function kitSettings<C extends z.ZodTypeAny>(
  kit: { readonly kitName: string; readonly configSchema: C },
  options: { key?: string } = {},
): KitSettings<C> {
  const schema = kit.configSchema;
  const settingsKey = options.key ?? kit.kitName;
  const path = settingsKey.split(".");

  const scopeValue = (from: ReadFrom, scope: SettingsScope): { file: string; value: unknown } | undefined => {
    const folder = scopeFolderOf(from, scope);
    if (folder === undefined) return undefined;
    const file = join(folder, SETTINGS_FILE);
    if (scope === "folder" && settingsFileIsLink(folder)) {
      process.stderr.write(`Not reading ${file}: it is a link\n`);
      return { file, value: undefined };
    }
    return { file, value: getAt(readSettingsFile(folder), path) };
  };

  return {
    async read(from) {
      let merged: unknown;
      const sources: { file: string; value: unknown }[] = [];
      for (const { scope } of resolveScopes(from)) {
        const found = scopeValue(from, scope)!;
        // The folder's `trustedOnly` fields apply only from a trusted folder whose grant confirmed
        // this kit's values, by this kit's own key, and still matches (A1 (b)). Nothing else counts.
        const confirmed = isKitConfirmed(from.trust, { kitName: kit.kitName, key: settingsKey });
        const value = scope === "folder" && !confirmed ? withoutTrustedOnly(schema, found.value) : found.value;
        if (value === undefined) continue;
        sources.push({ file: found.file, value });
        merged = isObject(merged) && isObject(value) ? deepMerge(merged, value) : value;
      }
      const parsed = schema.safeParse(merged ?? {});
      if (parsed.success) return parsed.data;
      // Each problem is put to the file that holds its value: the folder's first, since it wins.
      const fileOf = (at: readonly (string | number)[]): string =>
        [...sources].reverse().find((source) => getAt({ v: source.value }, ["v", ...at.map(String)]) !== undefined)?.file ??
        sources.at(-1)?.file ??
        SETTINGS_FILE;
      throw new SettingsError(parsed.error.issues.map((issue) => ({ file: fileOf(issue.path), message: issueText(path, issue) })));
    },

    async readScope(from, scope) {
      return scopeValue(from, scope)?.value as z.input<C> | undefined;
    },

    async write(from, scope, value) {
      const folder = scopeFolderOf(from, scope);
      if (folder === undefined) throw new Error(`This read has no user scope to write settings to.`);
      if (scope === "folder" && !from.trust.trusted) {
        throw new Error(`${folder} is not a trusted folder, so its settings can't be written. Trust it with \`init\` first.`);
      }
      const file = join(folder, SETTINGS_FILE);
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw new SettingsError(parsed.error.issues.map((issue) => ({ file, message: issueText(path, issue) })));
      await mkdir(folder, { recursive: true });
      const lease = await acquireLock(`${file}.lock`, SETTINGS_LOCK_BOUNDS, { owner: "kitSettings", what: file });
      try {
        // The rename would replace the link with a plain file holding its target's other keys.
        if (scope === "folder" && settingsFileIsLink(folder)) throw new Error(`Not writing ${file}: it is a link`);
        await atomicWriteFile(file, `${JSON.stringify(setAt(readSettingsFile(folder), path, value), null, 2)}\n`);
      } finally {
        releaseLock(lease);
      }
    },
  };
}

/** One schema problem as a sentence naming its key in the file. */
function issueText(path: readonly string[], issue: z.ZodIssue): string {
  const at = [...path, ...issue.path.map(String)].join(".");
  if (issue.code === "unrecognized_keys") {
    return `"${at}": ${issue.keys.map((k) => `"${k}"`).join(", ")} ${issue.keys.length === 1 ? "is not a setting" : "are not settings"}`;
  }
  return `"${at}": ${issue.message}`;
}
