/** The *Threads* tab: the threads of the teammate on screen, newest first, with the closed ones folded under them. */
import { useState, type ComponentType, type ReactNode } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";
import "./threads.css";
import { useOffered, useThreads, type Thread } from "./api";
import { NotYet, ThreadsIcon } from "./parts";

type Props = { workerId: string; SheetItem: ComponentType<{ sheet: string; item: string; children: ReactNode }> };

const TURNS = viewRef("workforce-roster", "sessionTurns");

/** What a thread is doing now: answering, or waiting on the user. */
function State({ sessionId }: { sessionId: string }) {
  const turns = (useView(TURNS, { sessionId } as never).value ?? []) as readonly { status: string }[];
  if (turns.some((turn) => turn.status === "suspended")) return <span className="threads-state" data-state="waiting">Needs you</span>;
  if (turns.some((turn) => turn.status === "in_progress")) return <span className="threads-state">Answering</span>;
  return null;
}

/** When a thread was started: the time today, the date before that. */
function startedOn(at: number): string {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function ThreadsTab({ workerId, SheetItem }: Props) {
  const { threads: all, stale, refresh } = useThreads();
  const offered = useOffered(workerId);
  const [unfolded, setUnfolded] = useState(false);
  if (all === undefined) return <NotYet failed={stale} retry={refresh} />;
  const threads = all.filter((thread) => thread.workerId === workerId).reverse();
  const closed = threads.filter((thread) => thread.closedAt !== null);
  const list = (some: readonly Thread[]) => (
    <ul className="threads-list">
      {some.map((thread) => (
        <li key={thread.replyId}>
          <SheetItem sheet="threads/thread" item={thread.replyId}>
            <span className="threads-title">{thread.title}</span>
            <span className="threads-meta">
              <time dateTime={new Date(thread.createdAt).toISOString()}>{startedOn(thread.createdAt)}</time>
              <State sessionId={thread.sessionId} />
            </span>
          </SheetItem>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="threads-tab">
      {threads.length === 0 ? (
        <div className="threads-empty">
          <ThreadsIcon />
          <strong>No threads yet</strong>
          <p>{offered === false ? "This teammate doesn't take threads. The others do." : "Press Start thread under any reply to talk about just that. This conversation stays as it is."}</p>
        </div>
      ) : null}
      {list(threads.filter((thread) => thread.closedAt === null))}
      {closed.length > 0 ? (
        <details open={unfolded} onToggle={(event) => setUnfolded(event.currentTarget.open)}>
          <summary>Closed · {closed.length}</summary>
          {/* Each row reads its thread's state, and closed ones only add up. */}
          {unfolded ? list(closed) : null}
        </details>
      ) : null}
    </div>
  );
}
