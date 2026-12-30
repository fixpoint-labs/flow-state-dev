/** The plugin's notes in the page, read once however many replies ask, and how a button starts one. */
import type { ComponentType, ReactNode } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useAction, useView } from "@flow-state-dev/react";

export interface Note {
  readonly replyId: string;
  readonly workerId: string;
  readonly sessionId: string;
  readonly text: string;
}

/** What Workstation draws a reply button with: the plugin writes its own type, as an installed one does. */
export interface ReplyButtonProps extends Note {
  readonly openSheet: (key: string, item?: string) => void;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

const LIST = viewRef("reply-notes", "list");

export function useNotes() {
  const { value, refresh } = useView(LIST, {} as never);
  return { notes: (value as { notes: readonly Note[] } | undefined)?.notes, refresh };
}

/** `start(note)` resolves once the note is kept, and rejects when it isn't. */
export function useStartNote() {
  const { execute, loading } = useAction({ flowKind: "reply-notes", action: "start", result: true });
  const start = async ({ replyId, workerId, sessionId, text }: Note) => {
    const result = await execute({ replyId, workerId, sessionId, text }, `reply-notes-${crypto.randomUUID()}`);
    if (result.status !== "completed") throw new Error(result.error?.message ?? "Could not start the note.");
  };
  return { start, starting: loading };
}
