/** What type of work a running task's note says it is doing, for the one icon a compact card shows in the note's place. */

/** The types of work a note tells apart. `message` is any other words: what the run last said. */
export type WorkType = "thinking" | "command" | "edit" | "read" | "search" | "fetch" | "plan" | "tool" | "check" | "start" | "message";

/**
 * How each type's note starts: the words orchestration's `progressNoteOf` leads a tool call with, and
 * harness-manager's own for a run's phases. The row keeps only the words, so a message that happens to
 * start with one of them reads as that type.
 */
const STARTS: readonly (readonly [WorkType, RegExp])[] = [
  ["thinking", /^Thinking…$/],
  ["plan", /^Updating the plan$/],
  ["check", /^Checking the work…$/],
  ["start", /^(Starting…$|Preparing |Waiting for the (folder|worktree), )/],
  ["command", /^Running /],
  ["edit", /^Editing /],
  ["read", /^Reading /],
  ["search", /^Searching "/],
  ["fetch", /^Fetching /],
  ["tool", /^Using /],
];

/** The type of work `note` (a card's `nowLine`) says. */
export const workTypeOf = (note: string): WorkType => STARTS.find(([, starts]) => starts.test(note))?.[0] ?? "message";
