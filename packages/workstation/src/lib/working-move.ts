/**
 * What a turn is doing, as the move its working dots make (`WorkingDots`), so
 * the dots tell a search from a command before the words are read. The small
 * dots stand for anything that isn't a step: thinking, writing, picking the
 * next step.
 */
import { knownToolVerbs } from "@flow-state-dev/ui/components/tool-grouping.ts";

/**
 * - `dots`: thinking or writing, the default.
 * - `gather`: bringing in another worker.
 * - `lens`: searching.
 * - `run`: reading.
 * - `keys`: writing a file.
 * - `belt`: running a command.
 * - `hop`: any other tool.
 * - `bounce`: a step failed, and it is trying something else.
 */
export type WorkingMove = "dots" | "gather" | "lens" | "run" | "keys" | "belt" | "hop" | "bounce";

/** The move for each phrase the registry has for a finished call: tools that share a phrase share its move. */
const MOVE_OF: Readonly<Record<string, WorkingMove>> = {
  "started a task": "gather",
  "retried a task": "gather",
  "asked a teammate": "gather",
  "sent a message": "gather",
  "hired a teammate": "gather",
  "ran a search": "lens",
  "searched the code": "lens",
  "looked for files": "lens",
  "read a file": "run",
  "fetched a page": "run",
  "read a conversation": "run",
  "wrote a file": "keys",
  "created a file": "keys",
  "edited a file": "keys",
  "deleted a file": "keys",
  "ran a command": "belt",
};

/** The move for a call of `tool` under way. */
export const moveOf = (tool: string): WorkingMove => MOVE_OF[knownToolVerbs(tool)?.singular ?? ""] ?? "hop";
