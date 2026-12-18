/**
 * One wait per turn: a turn waits for an answer with one call at a time,
 * never two side by side in one model step: `askUser` (the user) and
 * workforce's `askSession` (another worker) share it. The first call takes
 * the turn's wait, and every other call is refused while it holds it. A
 * question that holds the task keeps it (the turn is over); an answered stop
 * or session question gives it back ({@link releaseTurnWait}), so the turn
 * may ask again.
 *
 * Keyed on the running request (`ctx.request.identity.id`), so a turn with no
 * task is covered too, and never on which holds a row has open now: an open
 * hold says what waits on a person now, not which turn opened it. A task turn
 * that asked is also read from its row's turn-asked fact (`askedInTurn`,
 * written by the question itself), for a resume in another process.
 */
import { onRequestEnded } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Task, TaskClaimTicket } from "../tasks";
import { askedOnTicket } from "../tasks/collection/holds";

/** The running requests whose turn already asked. Each leaves at its request's end, a suspension included. */
const taken = new Set<string>();

/**
 * Take the turn's one wait on the user. A turn that stops for the user ends its request, so a
 * resume's replay of the same call finds the turn's mark gone and takes it again.
 *
 * @param held The task the turn holds, when it holds one.
 * @returns `undefined` when the wait is this call's (taken now, or a replay of a question the
 *   row already records for this turn), or `"asked"` when another call in the turn took it first.
 */
export function takeTurnWait(
  ctx: BlockContext,
  held: { readonly claim: TaskClaimTicket; readonly row: Task | undefined } | undefined
): "asked" | undefined {
  const key = ctx.request.identity.id;
  if (taken.has(key)) return "asked";
  // A replay of this turn's question in another process: the write it repeats is deduped by `runOnce`.
  if (held !== undefined && askedOnTicket(held.row, held.claim)) return undefined;
  taken.add(key);
  onRequestEnded(ctx, () => {
    taken.delete(key);
  });
  return undefined;
}

/** Give the turn's wait back once its answer came (a stop the user answered, a worker's answer), so the turn may ask again. */
export function releaseTurnWait(ctx: BlockContext): void {
  taken.delete(ctx.request.identity.id);
}
