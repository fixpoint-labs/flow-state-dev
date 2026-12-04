// FIX-2879 D3; BP-031.
/**
 * The user's own conversation a session's work traces to: the session
 * itself when it is one, else the conversation reached by walking the filing
 * links (`filingSessionId`) up from a task's or a delegate's session, one
 * session at a time. The links are server-written at each hand-over, and each
 * is checked against the session it names, lineage included, so a
 * conversation deleted and made again under its id is not the one the work
 * was filed from.
 *
 * Read for a value the user writes on their conversation and nothing
 * carries down (a session field marked `written: "turn"`): a session their
 * conversation's work opened reads the conversation's current value.
 */
import { requestHostOf } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { linkedSessionOf } from "../projects/work-project";
import { FILING_SESSION_STATE_KEY } from "../workers/keys";
import { filingSessionIdOf, sessionIdOfFiling } from "./filing-session";

/** Where a session's work traces to. */
export type ConversationTrace =
  /**
   * The user's own conversation: its state, as the session list shows it
   * (its exposed fields and its readonly ones), and the state of each
   * session walked through on the way, the filing session's first; empty
   * when the session is the conversation.
   */
  | { readonly kind: "conversation"; readonly state: Readonly<Record<string, unknown>>; readonly through: readonly Readonly<Record<string, unknown>>[] }
  /** A session born with no filing link: a workstream lead's or a project coordinator's. */
  | { readonly kind: "unlinked"; readonly through: readonly Readonly<Record<string, unknown>>[] }
  /** A filing link that no longer reaches its conversation, and why. */
  | { readonly kind: "unresolved"; readonly why: string };

/** Where the work of `ctx`'s session traces to ({@link ConversationTrace}). */
export async function conversationOf(ctx: BlockContext): Promise<ConversationTrace> {
  let state: Readonly<Record<string, unknown>> = ctx.session.state;
  if (linkedSessionOf(state) === undefined) return { kind: "conversation", state, through: [] };
  const sessions = requestHostOf(ctx)?.sessions;
  if (sessions === undefined) return { kind: "unresolved", why: "this host can't read the sessions it was filed from" };
  const through: Readonly<Record<string, unknown>>[] = [];
  for (;;) {
    through.push(state);
    const link = state[FILING_SESSION_STATE_KEY];
    if (typeof link !== "string") return { kind: "unlinked", through };
    const id = sessionIdOfFiling(link);
    const view = await sessions.read(id);
    if (view === undefined || (await filingSessionIdOf({ identity: { id }, lineageId: view.lineageId })) !== link) {
      return { kind: "unresolved", why: `the conversation it was filed from, "${id}", is gone` };
    }
    // Links are readonly fields, which `read` answers; the conversation's own values are read from the list.
    if (linkedSessionOf(view.state) === undefined) {
      // The same incarnation the link was checked against: one made again between the two reads isn't it.
      const listed = (await sessions.list({ ids: [id] })).sessions[0];
      if (listed === undefined || listed.lineageId !== view.lineageId) {
        return { kind: "unresolved", why: `the conversation it was filed from, "${id}", is gone` };
      }
      return { kind: "conversation", state: listed.state, through };
    }
    state = view.state;
  }
}
