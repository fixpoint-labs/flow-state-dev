/**
 * *Code with*: the coder, and optionally one of its models, a conversation's
 * coding tasks run on. The server holds the pick on the conversation (the
 * harness kit's `codeWith` session field) and writes it into each coding task
 * it files; the screen only reads it, and sends a new one beside a line (a
 * send's `fields`). No text of the line carries it.
 */
import { useEffect, useSyncExternalStore } from "react";
import { deepEqual } from "@flow-state-dev/core/helpers";
import { CODE_WITH_FIELD, type CodeWith } from "@flow-state-dev/harness-manager/browser";
import { useAppClient } from "../app/provider";

/** The pick `state` holds under the field's name (a session's state, or what a write answered); `null` for none. */
export function pickIn(state: Readonly<Record<string, unknown>> | undefined): CodeWith | null {
  const held = state?.[CODE_WITH_FIELD] as Partial<CodeWith> | null | undefined;
  return typeof held?.harness === "string" ? (held as CodeWith) : null;
}

/**
 * What a send carries for a pick made in the picker: the pick as the turn's
 * `codeWith` field, or `undefined` when nothing was picked or the
 * conversation already holds that pick, so a line with no new pick sends no
 * field and the server's one stands.
 */
export function pickFields(picked: CodeWith | undefined, held: CodeWith | null | undefined): Record<string, unknown> | undefined {
  return picked === undefined || deepEqual(picked, held) ? undefined : { [CODE_WITH_FIELD]: picked };
}

/** A picked model as the picker names it: its id. */
export const modelName = (model: NonNullable<CodeWith["model"]>): string => (typeof model === "string" ? model : model.id);

/**
 * Conversation `sessionId`'s pick as the server holds it, read off the
 * session when the conversation opens, so a reload or another machine shows
 * it; a send or a re-run that writes one updates it (the conversations'
 * `setPick`). `null` for no pick, `undefined` until read.
 */
export function useCodeWith(sessionId: string): CodeWith | null | undefined {
  const { client, conversations } = useAppClient();
  useEffect(() => {
    let live = true;
    const before = conversations.pickOf(sessionId);
    client.sessions.get(sessionId).then(
      // A pick written while the read was out (a send, a re-run) is newer than what the read found.
      (session) => live && conversations.pickOf(sessionId) === before && conversations.setPick(sessionId, pickIn(session.state)),
      // A failed read leaves it unread: the picker shows the lab's default, and the next send still says what it picked.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, conversations, sessionId]);
  return useSyncExternalStore(conversations.subscribe, () => conversations.pickOf(sessionId));
}
