/**
 * Pure helpers for tool-call summary-label composition.
 *
 * Kept free of DOM / component imports so it can be unit-tested directly
 * and reused from any UI layer. The grouping walk itself lives in
 * `@flow-state-dev/react`'s ItemsRenderer so framework filters (dedup,
 * sub-agent, container-owner suppression) run before grouping. This file
 * is responsible for the verb-phrase vocabulary and label composition, and
 * for where a run of steps stands: each step's state, the run's, and the
 * words that say it.
 */

import { mcpServerOf, toolBaseName, toolOutcome } from "./tool-naming";

/**
 * Verb-phrase entry for a tool. Three forms: a singular phrase used when a
 * group contains exactly one call of this tool, a function that produces
 * the plural phrase for N calls, and a present-tense phrase for a call
 * still under way.
 *
 * Group merging keys on the `singular` string: tools that share a singular
 * phrase (e.g. `web_search` and `search` both → "ran a search") merge into
 * a single phrase in the composed label.
 */
export type ToolVerbs = {
  singular: string;
  plural: (n: number) => string;
  /** The phrase while one call is under way ("reading a file"). */
  present: string;
};

/**
 * Maximum number of distinct verb phrases before the composed label
 * collapses to the generic "Ran N tools" form. Keeps labels readable.
 */
export const TOOL_GROUP_DISTINCT_CAP = 4;

/**
 * Data-driven verb-phrase lookup. Extend this map with additional tool
 * names to tune the summary labels. An MCP tool reads as its server ("used
 * Linear"); other unknown tools fall back to a generic "ran <tool-name>" phrase.
 */
export const TOOL_VERB_MAP: Record<string, ToolVerbs> = {
  web_search: { singular: "ran a search", present: "running a search", plural: (n) => `ran ${n} searches` },
  search:     { singular: "ran a search", present: "running a search", plural: (n) => `ran ${n} searches` },
  fetch:      { singular: "fetched a page", present: "fetching a page", plural: (n) => `fetched ${n} pages` },
  web_fetch:  { singular: "fetched a page", present: "fetching a page", plural: (n) => `fetched ${n} pages` },
  read:       { singular: "read a file", present: "reading a file", plural: (n) => `read ${n} files` },
  read_file:  { singular: "read a file", present: "reading a file", plural: (n) => `read ${n} files` },
  write:      { singular: "wrote a file", present: "writing a file", plural: (n) => `wrote ${n} files` },
  write_file: { singular: "wrote a file", present: "writing a file", plural: (n) => `wrote ${n} files` },
  create_file:{ singular: "created a file", present: "creating a file", plural: (n) => `created ${n} files` },
  edit:       { singular: "edited a file", present: "editing a file", plural: (n) => `edited ${n} files` },
  edit_file:  { singular: "edited a file", present: "editing a file", plural: (n) => `edited ${n} files` },
  delete:     { singular: "deleted a file", present: "deleting a file", plural: (n) => `deleted ${n} files` },
  delete_file:{ singular: "deleted a file", present: "deleting a file", plural: (n) => `deleted ${n} files` },
  bash:       { singular: "ran a command", present: "running a command", plural: (n) => `ran ${n} commands` },
  run_command:{ singular: "ran a command", present: "running a command", plural: (n) => `ran ${n} commands` },
  // A coding harness's own tools: Claude Code's, Codex's and Cursor's.
  shell:      { singular: "ran a command", present: "running a command", plural: (n) => `ran ${n} commands` },
  command_execution: { singular: "ran a command", present: "running a command", plural: (n) => `ran ${n} commands` },
  multiedit:  { singular: "edited a file", present: "editing a file", plural: (n) => `edited ${n} files` },
  // Codex's one tool for changing files: an edit, as Claude Code's and Cursor's are.
  file_change:{ singular: "edited a file", present: "editing a file", plural: (n) => `edited ${n} files` },
  grep:       { singular: "searched the code", present: "searching the code", plural: (n) => `searched the code ${n} times` },
  glob:       { singular: "looked for files", present: "looking for files", plural: (n) => `looked for files ${n} times` },
  load_tools: { singular: "loaded tools", present: "loading tools", plural: () => "loaded tools" },
  // A harness's skill call (Claude Code's `Skill`).
  skill:      { singular: "used a skill", present: "using a skill", plural: (n) => `used ${n} skills` },
  // Workforce's project reads, which merge with any other read, search or listing.
  readProjectSource: { singular: "read a file", present: "reading a file", plural: (n) => `read ${n} files` },
  grepProjectSource: { singular: "searched the code", present: "searching the code", plural: (n) => `searched the code ${n} times` },
  globProjectSource: { singular: "looked for files", present: "looking for files", plural: (n) => `looked for files ${n} times` },
  // The task board's tools and a worker's own.
  createTask: { singular: "started a task", present: "starting a task", plural: (n) => `started ${n} tasks` },
  getTask: { singular: "checked on a task", present: "checking on a task", plural: (n) => `checked on tasks ${n} times` },
  updateTask: { singular: "updated a task", present: "updating a task", plural: (n) => `updated tasks ${n} times` },
  listTasks: { singular: "looked over the tasks", present: "looking over the tasks", plural: (n) => `looked over the tasks ${n} times` },
  showWaitingTask: { singular: "showed what waits on you", present: "showing what waits on you", plural: () => "showed what waits on you" },
  askUser: { singular: "asked you", present: "asking you", plural: (n) => `asked you ${n} times` },
  askSession: { singular: "asked a teammate", present: "asking a teammate", plural: (n) => `asked teammates ${n} times` },
  tell: { singular: "sent a message", present: "sending a message", plural: (n) => `sent ${n} messages` },
  reportProgress: { singular: "noted progress", present: "noting progress", plural: (n) => `noted progress ${n} times` },
  consultSessionHistory: { singular: "read a conversation", present: "reading a conversation", plural: (n) => `read ${n} conversations` },
  retryTask: { singular: "retried a task", present: "retrying a task", plural: (n) => `retried ${n} tasks` },
  // A Workforce coordinator's own tools: its roster, routines, reviewers and delegates.
  hire: { singular: "hired a teammate", present: "hiring a teammate", plural: (n) => `hired ${n} teammates` },
  fire: { singular: "asked to fire a teammate", present: "asking to fire a teammate", plural: (n) => `asked to fire ${n} teammates` },
  listRoutines: { singular: "looked over the routines", present: "looking over the routines", plural: (n) => `looked over the routines ${n} times` },
  saveRoutine: { singular: "saved a routine", present: "saving a routine", plural: (n) => `saved ${n} routines` },
  pauseRoutine: { singular: "paused a routine", present: "pausing a routine", plural: (n) => `paused ${n} routines` },
  deleteRoutine: { singular: "deleted a routine", present: "deleting a routine", plural: (n) => `deleted ${n} routines` },
  setGitHubReviewers: { singular: "set the GitHub reviewers", present: "setting the GitHub reviewers", plural: (n) => `set the GitHub reviewers ${n} times` },
  listDelegates: { singular: "looked over who takes its work", present: "looking over who takes its work", plural: (n) => `looked over who takes its work ${n} times` },
  addDelegate: { singular: "added a delegate", present: "adding a delegate", plural: (n) => `added ${n} delegates` },
  removeDelegate: { singular: "removed a delegate", present: "removing a delegate", plural: (n) => `removed ${n} delegates` },
  setFallback: { singular: "set a fallback", present: "setting a fallback", plural: (n) => `set a fallback ${n} times` },
};

/**
 * The map's entry for a tool name, in any case (Claude Code says `Bash`), or
 * `undefined` for a tool the map doesn't know. The one lookup every caller
 * shares. A caller that must not repeat an unknown name (it may carry a
 * payload) reads `undefined` as "a tool" rather than echoing it.
 */
export function knownToolVerbs(toolName: string): ToolVerbs | undefined {
  const base = toolBaseName(toolName);
  return TOOL_VERB_MAP[base] ?? TOOL_VERB_MAP[base.toLowerCase()];
}

/** Look up verbs for a tool name. An MCP tool is its server's, so a server's calls merge; any other unknown tool gets a generic phrase that names it. */
function verbsFor(toolName: string): ToolVerbs {
  const known = knownToolVerbs(toolName);
  if (known !== undefined) return known;
  const server = mcpServerOf(toolName);
  if (server !== undefined) return { singular: `used ${server}`, plural: (n) => `used ${server} ${n} times`, present: `using ${server}` };
  return {
    singular: `ran \`${toolName}\``,
    plural: (n) => `ran \`${toolName}\` ${n} times`,
    present: `running \`${toolName}\``,
  };
}

function capitalizeFirst(s: string): string {
  if (s.length === 0) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function joinClauses(clauses: string[]): string {
  if (clauses.length === 0) return "";
  if (clauses.length === 1) return clauses[0];
  if (clauses.length === 2) return `${clauses[0]} and ${clauses[1]}`;
  // Oxford comma for 3+ clauses.
  const head = clauses.slice(0, -1).join(", ");
  return `${head}, and ${clauses[clauses.length - 1]}`;
}

/**
 * Composes a Level-1 summary label from a batch of consecutive tool calls.
 *
 *   composeToolGroupLabel(["web_search", "web_search", "write_file"])
 *   // → "Ran 2 searches and wrote a file"
 *
 * Rules:
 *  - Tools sharing a singular phrase merge into one clause.
 *  - A group with more than {@link TOOL_GROUP_DISTINCT_CAP} distinct clauses
 *    collapses to "Ran N tools".
 *  - First word capitalized; subsequent clauses lower-case.
 *  - Comma-joined; Oxford comma when 3+ clauses, plain "and" for 2.
 */
export function composeToolGroupLabel(toolNames: string[]): string {
  if (toolNames.length === 0) return "";

  // Group by singular-phrase identity; preserve first-seen ordering.
  const order: string[] = [];
  const countsByKey = new Map<string, number>();
  const verbsByKey = new Map<string, ToolVerbs>();
  for (const name of toolNames) {
    const verbs = verbsFor(name);
    const key = verbs.singular;
    if (!countsByKey.has(key)) {
      order.push(key);
      verbsByKey.set(key, verbs);
    }
    countsByKey.set(key, (countsByKey.get(key) ?? 0) + 1);
  }

  if (order.length > TOOL_GROUP_DISTINCT_CAP) {
    return capitalizeFirst(`ran ${toolNames.length} tools`);
  }

  const clauses = order.map((key) => {
    const verbs = verbsByKey.get(key)!;
    const count = countsByKey.get(key)!;
    return count === 1 ? verbs.singular : verbs.plural(count);
  });

  return capitalizeFirst(joinClauses(clauses));
}

/** One call, as the label composer sees it. */
export type ToolCallLabelInput = { name: string; intent?: string };

/** Phrases kept before the rest are counted as "+N more". */
export const TOOL_GROUP_INTENT_CAP = 3;

/** Intents in order. Calls with none fold into the name-based phrase. */
export function composeToolCallsLabel(calls: ToolCallLabelInput[]): string {
  const phrases: string[] = [];
  let unnamed: string[] = [];
  const flush = () => {
    if (unnamed.length === 0) return;
    phrases.push(composeToolGroupLabel(unnamed));
    unnamed = [];
  };
  for (const call of calls) {
    if (call.intent === undefined) unnamed.push(call.name);
    else {
      flush();
      phrases.push(call.intent);
    }
  }
  flush();

  if (phrases.length <= TOOL_GROUP_INTENT_CAP) return phrases.join(" · ");
  const shown = phrases.slice(0, TOOL_GROUP_INTENT_CAP).join(" · ");
  return `${shown} · +${phrases.length - TOOL_GROUP_INTENT_CAP} more`;
}

/** Where one step, or a run of steps, stands. A state, never a colour: each app draws its own. */
export type ToolStepStatus = "running" | "waiting" | "completed" | "error";

/** A call's own status, as a host reads it off its item, before its result is read. */
export type ToolCallStatus = "running" | "waiting" | "failed" | "done";

/**
 * One call's state: its status, and, once it is done, whether its result
 * reports a failure ({@link toolOutcome}). A refused read is as failed as a
 * thrown one.
 */
export function toolStepState(status: ToolCallStatus, toolName: string, output?: unknown): ToolStepStatus {
  if (status === "failed") return "error";
  if (status === "waiting") return "waiting";
  if (status === "running") return "running";
  return toolOutcome(toolName, output) === "failed" ? "error" : "completed";
}

/** A run's state from its steps': failed over waiting over running over done. */
export function toolRunState(states: readonly ToolStepStatus[]): ToolStepStatus {
  if (states.includes("error")) return "error";
  if (states.includes("waiting")) return "waiting";
  if (states.includes("running")) return "running";
  return "completed";
}

/**
 * A line with its state in words: "…" while running, "(failed)" or
 * "(waiting)" after it, "(2 failed)" for `count` of a run of `total` steps.
 */
export function withToolState(label: string, state: ToolStepStatus, count = 1, total = 1): string {
  if (state === "running") return `${label}…`;
  if (state === "error" || state === "waiting") {
    const word = state === "error" ? "failed" : "waiting";
    return total > 1 ? `${label} (${count} ${word})` : `${label} (${word})`;
  }
  return label;
}

/**
 * Each step of a run with whether it was redone: a failed step that a later
 * step of the same tool completed was an attempt, not an error, so it reads
 * `completed` here (`redone: true`) and the run isn't failed for it. Only
 * the tool's name is compared, and only within the run given.
 */
export function withRedone<T extends { tool: string; state: ToolStepStatus }>(steps: readonly T[]): Array<T & { redone: boolean }> {
  return steps.map((step, i) => {
    const redone = step.state === "error" && steps.slice(i + 1).some((later) => later.tool === step.tool && later.state === "completed");
    return { ...step, state: redone ? "completed" : step.state, redone };
  });
}

/** A redone step's words: "Tried openWorkstream", "Tried read src/a.ts". */
export function triedLabel(label: string): string {
  return `Tried ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}
