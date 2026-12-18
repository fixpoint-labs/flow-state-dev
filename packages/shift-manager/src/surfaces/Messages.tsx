// FIX-1989; FIX-2310; FIX-2318.
/**
 * Who talked to whom, from the user's message log.
 * A message makes no task row, so nothing here is on Tasks.
 *
 * A message that asks for a reply says where its answer is:
 * waiting, answered, or, when its sender waited, answered after
 * the wait ended.
 */
import { useMemo, useRef } from "react";
import { EmptyState, Meta, ScreenTitle, SectionFailure } from "../components/ui";
import { workerLabel } from "../lib/shift";
import { firstLine, exchangesOf, useMessages, type WorkerMessageResourceState } from "../lib/messages";
import { RouteLink } from "../components/RouteLink";
import { clockTime } from "../lib/shell";

function Side({ worker, sessionId, testId }: { worker: string; sessionId: string | undefined; testId: string }) {
  // A board answer reached no session: its recipient is named, not linked.
  if (sessionId === undefined) {
    return (
      <span className="font-mono text-xs font-medium" data-testid={testId}>
        {workerLabel(worker)}
      </span>
    );
  }
  return (
    <RouteLink
      className="font-mono text-xs font-medium underline-offset-2 hover:underline"
      to={{ level: "session", sessionId }}
      data-testid={testId}
      data-session-id={sessionId}
      title={`Open ${workerLabel(worker)}'s session`}
    >
      {workerLabel(worker)}
    </RouteLink>
  );
}

function statusNote(row: WorkerMessageResourceState): string | null {
  if (row.status === "refused") return "not delivered";
  if (row.status === "undeliverable") return "couldn't be delivered";
  if (row.status === "unconfirmed") return "on its way";
  return null;
}

/** Where a waited message's answer is, or `null` for a plain message or one that ended undelivered. */
function replyNote(row: WorkerMessageResourceState): string | null {
  if (row.deadlineAt === undefined || row.status === "refused" || row.status === "undeliverable") return null;
  if (row.answeredBy === undefined) return row.queuedBehind === "user" ? "reply · waiting on the user" : "reply · waiting";
  return row.waitEndedAt !== undefined ? "reply · answered late" : "reply · answered";
}

function MessageLine({ row }: { row: WorkerMessageResourceState }) {
  const note = statusNote(row);
  const reply = replyNote(row);
  return (
    <li
      className="grid grid-cols-[max-content_max-content_1fr] items-baseline gap-x-3 py-1.5"
      data-testid="message"
      data-message-id={row.id}
      data-from={row.from}
      data-to={row.to}
      data-status={row.status}
    >
      <Meta className="text-muted-foreground" testId="message-when">
        {clockTime(row.at)}
      </Meta>
      <span className="flex items-baseline gap-1.5 whitespace-nowrap">
        <Side worker={row.from} sessionId={row.fromSession} testId="message-from" />
        <span className="text-muted-foreground" aria-hidden>
          →
        </span>
        <Side worker={row.to} sessionId={row.boardOnly === true ? undefined : row.toSession} testId="message-to" />
      </span>
      <span className="min-w-0 truncate text-sm" data-testid="message-text" title={row.text}>
        {firstLine(row.text)}
        {reply === null ? null : (
          <Meta className="ml-2 text-muted-foreground" testId="message-reply-state">
            {reply}
          </Meta>
        )}
        {note === null ? null : (
          <Meta className="ml-2 text-destructive" testId="message-status">
            {note}
          </Meta>
        )}
      </span>
    </li>
  );
}

export function Messages() {
  const { rows, failure, reread, hasOlder, loadOlder } = useMessages();
  const exchanges = useMemo(() => (rows == null ? [] : exchangesOf(rows)), [rows]);
  const scroller = useRef<HTMLDivElement>(null);
  // Older pages load as the reader reaches the end of the ones already shown.
  const onScroll = () => {
    const el = scroller.current;
    if (el === null || !hasOlder) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) loadOlder();
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="messages">
      <header className="border-b border-foreground/20 px-[22px] py-3.5" data-testid="messages-header">
        <ScreenTitle>Messages</ScreenTitle>
        <Meta role="control" className="mt-1 block text-muted-foreground" testId="messages-summary">
          {rows === undefined
            ? "Reading…"
            : rows === null
              ? "No message log"
              : hasOlder
                ? `${rows.length} newest ${rows.length === 1 ? "message" : "messages"}, scroll for older`
                : `${rows.length} ${rows.length === 1 ? "message" : "messages"} between your workers, newest first`}
        </Meta>
      </header>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-[22px] py-3" data-testid="messages-scroller" onScroll={onScroll}>
        {failure !== undefined ? (
          <SectionFailure what="Messages" failure={failure} onRetry={reread} testId="messages-failure" />
        ) : rows === null ? (
          <EmptyState title="No messages" testId="messages-empty">
            This Lab keeps no roster for you, so your workers have no one to message.
          </EmptyState>
        ) : rows === undefined ? (
          <p className="text-sm text-muted-foreground" data-testid="messages-reading">
            Reading messages…
          </p>
        ) : exchanges.length === 0 ? (
          <EmptyState title="No messages yet" testId="messages-empty">
            When one of your workers messages another, it shows here.
          </EmptyState>
        ) : (
          <ol className="flex flex-col gap-3" data-testid="message-exchanges">
            {exchanges.map((exchange) => (
              <li key={exchange.id} className="border-l-2 border-foreground/20 pl-3" data-testid="message-exchange" data-exchange-id={exchange.id}>
                <ol>
                  {exchange.messages.map((row) => (
                    <MessageLine key={row.id} row={row} />
                  ))}
                </ol>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
