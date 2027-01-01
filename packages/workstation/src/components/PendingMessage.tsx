// FIX-3579.
/**
 * A message sent to this conversation that its teammate hasn't read yet: who
 * sent it, when, its first words, and what it waits on. One held behind a
 * question or an approval you haven't answered names it, and takes the answer
 * here (the conversation's own card for it may be far up the chat), or stops
 * the turn that asked. It is held a few minutes at most, then read anyway.
 */
import { errorText } from "@flow-state-dev/core/helpers";
import type { SuspensionItem } from "@flow-state-dev/core/items";
import { SuspensionCard } from "@flow-state-dev/ui/components/suspension-card.tsx";
import type { InboxViewValue, WorkerMessageResourceState } from "@flow-state-dev/workforce/browser";
import { useState } from "react";
import { useAppClient } from "../app";
import { useInbox } from "../lib/sessions";
import { LineTime } from "./LineTime";

/** An action on the card. */
const ACTION =
  "shrink-0 font-semibold underline underline-offset-2 hover:no-underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";

/** What holds a message: the open question or approval, and the turn that asked it. */
type Held = { title: string; flowId: string; requestId: string; item: SuspensionItem };

/** The oldest question or approval open in conversation `sessionId`; `undefined` when none is. */
export function heldBehind(inbox: Pick<InboxViewValue, "items"> | undefined, sessionId: string): Held | undefined {
  for (const { ask, source, detail, openedAt } of (inbox?.items ?? []).flatMap((item) => item.holds)) {
    if (source.kind !== "suspension" || source.flowId === null || detail?.sessionId !== sessionId) continue;
    const { suspensionId, requestId, flowId } = source;
    return {
      title: detail.title ?? ask.prompt,
      flowId,
      requestId,
      // The item its own card is drawn from, built from what the inbox read: the item may not be loaded here.
      item: {
        id: suspensionId,
        type: "suspension",
        status: "completed",
        suspensionId,
        suspensionStatus: "pending",
        requestId,
        itemIndex: 0,
        ts: openedAt,
        provenance: { blockName: "runtime", blockInstanceId: requestId, phase: "main" },
        reason: detail.kind === "approval" ? "user_approval" : "user_input",
        kind: detail.kind,
        message: detail.message,
        allow: [...(detail.allow ?? [])],
        ...(detail.title === undefined ? {} : { title: detail.title }),
        ...(detail.resumeSchema === undefined ? {} : { resumeSchema: detail.resumeSchema }),
        ...(detail.render === undefined ? {} : { render: detail.render }),
      },
    };
  }
  return undefined;
}

/** One message waiting to be read. */
export function PendingMessage({
  message,
  sessionId,
  from,
  own,
  reads,
}: {
  message: WorkerMessageResourceState;
  /** The conversation it was sent to. */
  sessionId: string;
  /** Who sent it, as the screen names them. */
  from: string;
  /** The teammate sent it to itself, from another of its conversations. */
  own: boolean;
  /** When it is read while nothing holds it, in words. */
  reads: string;
}) {
  const held = heldBehind(useInbox(), sessionId);
  const queued = message.queuedBehind === "user";
  const waits = !queued ? reads : held === undefined ? "waits for an earlier turn to end" : `waits for your answer to “${held.title}”`;
  return (
    <div data-pending={message.id} className="flex w-fit max-w-full flex-col gap-1 rounded-md border border-dashed border-attention bg-attention/15 px-3 py-1.5 font-mono text-xs text-foreground">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span data-pending-line>
          ← {from} {message.inReplyTo ? "replied" : "sent a message"}
          {own ? " from another conversation" : ""} · {waits}
        </span>
        <LineTime ts={message.at} />
      </div>
      <p className="truncate text-muted-foreground">{message.text}</p>
      {queued && held !== undefined ? <HeldActions key={held.item.suspensionId} held={held} /> : null}
    </div>
  );
}

/** Answer what holds the message, or stop the turn that asked it. */
function HeldActions({ held }: { held: Held }) {
  const { client } = useAppClient();
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = async () => {
    setStopping(true);
    setError(null);
    try {
      await client.flow(held.flowId).request(held.requestId).abort();
    } catch (failed) {
      setError(errorText(failed));
      setStopping(false);
    }
  };
  return (
    <>
      <div className="flex gap-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={ACTION}>
          {open ? "Hide question" : "Answer"}
        </button>
        <button type="button" disabled={stopping} onClick={() => void stop()} className={ACTION}>
          {stopping ? "Stopping…" : "Stop that turn"}
        </button>
      </div>
      {open ? <SuspensionCard item={held.item} isResolved={false} /> : null}
      {error === null ? null : (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
