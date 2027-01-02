/**
 * The settings the Settings screen edits: each one's words, and how it is held while it is edited. What
 * a person types is held as typed; a list, a map or a switch is held as the settings save it. Empty text,
 * or `undefined`, is a setting this folder leaves unset: the user settings' value stands, else the default.
 */
import { deepEqual } from "@flow-state-dev/core/helpers";

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `map` without its unset entries, or nothing when none is left. */
export function filled<T>(map: Readonly<Record<string, T | undefined>>): Record<string, T> | undefined {
  const set = Object.entries(map).filter((entry): entry is [string, T] => entry[1] !== undefined);
  return set.length === 0 ? undefined : Object.fromEntries(set);
}

/** How a setting is held: read from what is saved, and written back, `undefined` to leave it unset. */
interface Held<T> {
  readonly read: (saved: unknown) => T;
  readonly write: (held: T) => unknown;
}

/** One line of text, or one of a few values. */
const LINE: Held<string> = {
  read: (saved) => (typeof saved === "string" ? saved : ""),
  write: (typed) => typed.trim() || undefined,
};
/** A list typed one per line. */
const TYPED_LIST: Held<string> = {
  read: (saved) => (Array.isArray(saved) ? saved.join("\n") : ""),
  write: (typed) => {
    const list = typed.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    return list.length === 0 ? undefined : list;
  },
};
/** Milliseconds, typed as minutes. */
const MINUTES: Held<string> = {
  read: (saved) => (typeof saved === "number" ? String(Math.round(saved / 60_000)) : ""),
  write: (typed) => (typed.trim() === "" ? undefined : Number(typed) * 60_000),
};
/** A list picked from. One saved empty isn't unset: it turns off the user settings' list. */
const LIST: Held<readonly string[] | undefined> = {
  read: (saved) => (Array.isArray(saved) && saved.every((each) => typeof each === "string") ? saved : undefined),
  write: (held) => held,
};
const SWITCH: Held<boolean | undefined> = { read: (saved) => (typeof saved === "boolean" ? saved : undefined), write: (held) => held };
const mapOf = <T>(): Held<Readonly<Record<string, T>> | undefined> => ({ read: (saved) => (isRecord(saved) ? filled(saved as Record<string, T>) : undefined), write: (held) => held });

/** Every setting the form holds. */
export const FIELDS = {
  name: { label: "Team name", hint: "On the sign-in page.", ...LINE },
  model: { label: "Team model", hint: "The model the team answers on.", ...LINE },
  // Read, never written here: the list the next three change.
  models: { label: "Models", hint: "", ...LIST },
  // All three drawn as one list (`EnabledModels`), under the first one's label.
  modelsOff: { label: "Enabled models", hint: "The only models that run. One that is off is offered nowhere, and refused if a plugin or a teammate saved with it asks for it. Each is asked of the accounts in the Direct API order, unless you choose who to try first.", ...LIST },
  modelsAdded: { label: "Added models", hint: "", ...LIST },
  routeFirst: { label: "Try first", hint: "", ...mapOf<string>() },
  // Drawn as the Direct API section's rows (`RouteOrder`).
  routeOrder: { label: "Order", hint: "", ...LIST },
  backupModels: { label: "Backup models", hint: "They answer, in this order, when no account above can serve the model asked for.", ...LIST },
  utilityModel: { label: "Small helper jobs", hint: "Titles, labels and short lookups (intent/utility).", ...LINE },
  planModel: { label: "Planning", hint: "Working out the steps of a job (intent/plan).", ...LINE },
  synthesizeModel: { label: "Combining sources", hint: "Turning several texts into one answer (intent/synthesize).", ...LINE },
  codeModel: { label: "Writing code", hint: "Code a plugin writes itself (intent/code). Coding tasks run on a coding agent instead.", ...LINE },
  reasonModel: { label: "Hard questions", hint: "Work that needs careful reasoning (intent/reason).", ...LINE },
  setup: { label: "Setup command", hint: "Run first in each new coding worktree, such as pnpm install --frozen-lockfile.", ...LINE },
  checks: { label: "Checks", hint: "One command per line. A coding task is done only when each passes.", ...TYPED_LIST },
  pass: { label: "Keys for coding runs", hint: "Names of variables set where Workstation runs, one per line, such as LINEAR_API_KEY. Each coding run is handed them, beyond its coding agent's own. None unless you name them.", ...TYPED_LIST },
  claudeUserSettings: { label: "Load my own Claude Code settings", hint: "Claude Code runs also load ~/.claude on this machine, as claude does in a terminal: your CLAUDE.md, skills, agents, plugins and MCP servers. Your hooks stay off.", ...SWITCH },
  codexSandbox: { label: "Sandbox Codex", hint: "Codex runs can change only their own checkout, its git data and temp files. They can still read your files and use the network. Off, they can do whatever your account can, as Claude Code runs do.", ...SWITCH },
  githubReads: { label: "Let read-only runs read GitHub", hint: "A Claude Code turn that can only read (such as one answering a comment on a merged pull request) has no shell, so it can't see a pull request's reviews, comments or checks. On, it gets one tool that only reads pull requests, issues, checks and Actions runs. It reads as the agents' GitHub account when one is set, else with your GitHub token, and the run never sees the token. It can change nothing there, but it reads any repository that account or token can. Off, it can't reach GitHub.", ...SWITCH },
  codingWorkIn: { label: "Where a coding task works", hint: "Used when the task doesn't say. In your current branch, one task works at a time, never over uncommitted changes, and its commits land on that branch.", ...LINE },
  codingLandOn: { label: "When a task finishes", hint: "Used when the task doesn't say. A pull request opens before you review the work. Kept on your computer, the commits stay on the task's own branch and aren't pushed.", ...LINE },
  // By coding agent, then by which of its tasks. Drawn as a card of its own (`CodingModels`).
  codingModels: { label: "Coding models", hint: "", ...mapOf<Readonly<Record<string, string>>>() },
  devtool: { label: "Show the DevTool", hint: "A tab on the left for looking under the hood: every conversation's requests, traces and stored data. It can also run actions. Its Resources and Suspensions views open only on this computer, without a sign-in.", ...SWITCH },
  runTimeoutMs: { label: "Run time limit (minutes)", hint: "Empty: a run stops after 20 quiet minutes or 4 hours.", ...MINUTES },
} as const;
type FieldName = keyof typeof FIELDS;
const FIELD_NAMES = Object.keys(FIELDS) as FieldName[];

/** Every setting as it is held: the draft the screen edits, and what is saved. */
export type Draft = { readonly [Name in FieldName]: ReturnType<(typeof FIELDS)[Name]["read"]> };

/** The setting `name` as it is held, from its saved value. */
export const read = <Name extends FieldName>(name: Name, saved: unknown) => FIELDS[name].read(saved) as Draft[Name];
export const readAll = (settings: Record<string, unknown>) => Object.fromEntries(FIELD_NAMES.map((name) => [name, read(name, settings[name])])) as Draft;

/** Whether a setting is left unset. */
export const isUnset = (held: Draft[FieldName]) => held === undefined || held === "";

/** The settings `a` and `b` hold differently. */
export const differing = (a: Draft, b: Draft) => FIELD_NAMES.filter((name) => !deepEqual(a[name], b[name]));

/** `settings` with `names` as `draft` holds them, and every other as it is. */
export function written(settings: Record<string, unknown>, draft: Draft, names: readonly FieldName[]): Record<string, unknown> {
  const next = { ...settings };
  for (const name of names) {
    const value = (FIELDS[name].write as (held: Draft[FieldName]) => unknown)(draft[name]);
    if (value === undefined) delete next[name];
    else next[name] = value;
  }
  return next;
}
