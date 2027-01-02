/**
 * A run that stopped on a call its harness refused, as a question for its owner.
 *
 * A harness that refuses a call with no one to ask (a permission mode or rule)
 * tells the model to stop and wait for the user, and the model does: its turn
 * ends as a clean finish with the work undone. Nobody was asked and nobody
 * declined, so the run is waiting for a go-ahead, not done. The manager holds
 * its task on this question, and the answer resumes the same session.
 */
import type { HarnessDeclinedCall } from "@flow-state-dev/core/harness";

/** How many refused calls the question names before it counts the rest. */
const NAMED_CALLS = 3;

/**
 * The question a run that ended on refused calls puts to its owner, or
 * `undefined` when it ended on none. Names each call and what refused it, and
 * never says the user did.
 */
export function declinedQuestion(declined: readonly HarnessDeclinedCall[] | undefined): string | undefined {
  if (declined === undefined || declined.length === 0) return undefined;
  const named = declined.slice(0, NAMED_CALLS).map((call) => `${call.toolName}${call.touches === null ? "" : ` on \`${call.touches}\``}, declined by ${call.by}`);
  const more = declined.length > NAMED_CALLS ? `, and ${declined.length - NAMED_CALLS} more` : "";
  return (
    `The run stopped and is waiting for a go-ahead: it tried ${named.join("; ")}${more}. ` +
    `No one was asked and the run's permissions are unchanged, so the same call is refused again. ` +
    `Answer to tell it how to go on, such as to work without it.`
  );
}
