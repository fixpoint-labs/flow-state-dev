/**
 * Which coding agent a filing takes, spelled once: the conversation's *Code
 * with* pick, then the kit's `defaultHarness` (the app's setting), then the
 * worker's own `harness:`. With none of them, nothing is chosen, and readiness
 * never picks one: the filing is refused with {@link nothingChosen}'s question,
 * which names the ready agents. Filing, its refusal, the coordinator's context
 * line and the readiness view's mark all read this one order.
 *
 * The setting is read before an unlocked worker's `harness:` because the model
 * chooses the worker: a filing outside a coding run carries what the user or
 * the app chose, and the worker's own word counts only when neither did.
 */
import type { HarnessReadinessView } from "./readiness";

/** What may name a filing's agent, each by harness id. */
export interface ChoiceSources {
  /** The conversation's *Code with* pick. */
  readonly pick?: string | undefined;
  /** The kit's `defaultHarness`: the app's setting. */
  readonly setting?: string | undefined;
  /** The worker's own `harness:`. Absent where no worker is known yet (the context line, the screen). */
  readonly worker?: string | undefined;
}

/** The agent `sources` choose, by harness id; `undefined` when nothing is chosen. */
export function chosenHarness({ pick, setting, worker }: ChoiceSources): string | undefined {
  return pick ?? setting ?? worker;
}

/** `text` ending in one full stop. */
const withStop = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** `Label (id)`, as the question names an agent: the label a user reads, the id a model or a setting uses. */
const named = (entry: HarnessReadinessView) => (entry.label === entry.harness ? entry.harness : `${entry.label} (${entry.harness})`);

/** `a`, `a and b`, `a, b and c`. */
const listed = (items: readonly string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * The ready agents among `entries` as the question and the context line name them, with their verb
 * (`Claude Code (claude-code) is ready`); `undefined` when none is.
 */
export function readyAgents(entries: readonly HarnessReadinessView[]): string | undefined {
  const ready = entries.filter((entry) => entry.ready);
  return ready.length === 0 ? undefined : `${listed(ready.map(named))} ${ready.length === 1 ? "is" : "are"} ready`;
}

/**
 * The question a coding filing with nothing chosen is refused with: pick an
 * agent in *Code with*, naming each one `entries` marks ready; with none ready,
 * what to run for each. Readiness informs the question and never answers it.
 */
export function nothingChosen(entries: readonly HarnessReadinessView[]): string {
  const ready = readyAgents(entries);
  if (ready !== undefined) return `no coding agent is chosen for this conversation. Ask the user to pick one in Code with: ${ready} here.`;
  const remedies = entries.map((entry) => `${named(entry)}: ${withStop(entry.reason ?? "its check failed")}${entry.remedy === null ? "" : ` ${withStop(entry.remedy)}`}`);
  return (
    `no coding agent is chosen for this conversation, and none is ready on this machine.` +
    `${remedies.length === 0 ? "" : ` ${remedies.join(" ")}`} Once one is, ask the user to pick it in Code with.`
  );
}
