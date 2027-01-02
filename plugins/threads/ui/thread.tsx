/**
 * One thread, in the plugin's sheet: the reply it is about, folded at the top, over Workstation's own
 * chat. Its session is made with the first message, so closing an unsent one leaves nothing.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { viewRef } from "@flow-state-dev/client";
import type { FileContent } from "@flow-state-dev/core/items";
import { ItemsRenderer, useClient, useFlowContext, useView, type ItemLine, type RendererRegistry } from "@flow-state-dev/react";
import { Chat } from "@flow-state-dev/workstation/plugin-ui";
import "./threads.css";
import { readItem, useReply, useThreadAction, useThreads, WORKER_FLOW, type Reply, type Thread } from "./api";
import { NotYet, ThreadsIcon } from "./parts";
import { withoutQuote, withQuote } from "./quote";

const TURNS = viewRef("workforce-roster", "sessionTurns");

type Told = { value: { to?: unknown; from?: string; inReplyTo?: string } };
type Drawn = ComponentType<{ item: Told }>;
/** Workstation's lines for a message sent and one received, with the main conversation named: it knows that one only by id here. */
function namedLines(drawn: RendererRegistry["data"], thread: { mainId: string; workerId: string }) {
  const as = (type: string, change: (value: Told["value"]) => Told["value"]) => {
    const Line = (drawn as Record<string, Drawn> | undefined)?.[type];
    return Line === undefined ? {} : { [type]: ({ item, ...rest }: { item: Told }) => <Line {...rest} item={{ ...item, value: change(item.value) }} /> };
  };
  return {
    // What arrives there is the user's line (`kit/brief.ts`), not the words the teammate sent.
    ...as("workforce:sent", (value) =>
      (value.to as { session?: string } | undefined)?.session === thread.mainId ? { ...value, to: "your main conversation", text: "only what you typed goes there" } : value,
    ),
    // The teammate's reply to itself is its main conversation's.
    ...as("workforce:received", (value) => (value.from === thread.workerId && value.inReplyTo !== undefined ? { ...value, from: "Your main conversation" } : value)),
  };
}

const readSent = (text: string) => ({ words: withoutQuote(text) });

/** The reply a thread is about, as a line, so it is drawn as the reply was. */
const quoted = (text: string) =>
  ({ kind: "assistant", id: "quote", requestId: "quote", item: { id: "quote", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text }] } }) as unknown as ItemLine;

export default function ThreadSheet({ item }: { item?: string }) {
  const { threads, stale, refresh } = useThreads();
  if (threads === undefined) return <NotYet failed={stale} retry={refresh} />;
  if (item === undefined) return null;
  const { replyId, reply } = readItem(item);
  const thread = threads.find((each) => each.replyId === replyId);
  if (thread === undefined && reply === undefined) return <p className="threads-note">There is no such thread.</p>;
  return <Talk replyId={replyId} reply={reply} thread={thread} refresh={refresh} />;
}

function Talk({ replyId, reply, thread, refresh }: { replyId: string; reply?: Reply; thread?: Thread; refresh: () => void }) {
  const client = useClient();
  const flow = client.flow(WORKER_FLOW);
  const open = useThreadAction("open");
  const close = useThreadAction("close");
  const sessionId = thread?.sessionId;
  const turns = (useView(TURNS, { sessionId } as never, { enabled: sessionId !== undefined, pollIntervalMs: 2_000 }).value ?? []) as readonly { id: string; status: string }[];
  const [problem, setProblem] = useState<string>();
  /** How much was said; unknown until an existing thread is read. */
  const [said, setSaid] = useState<number>();
  const onLines = useCallback((lines: readonly ItemLine[]) => setSaid(lines.length), []);
  /** Puts the cursor in the message box, once for each new `n`. */
  const [focus, setFocus] = useState({ text: "", n: 1 });

  const { renderers } = useFlowContext();
  const workerId = thread?.workerId ?? reply!.workerId;
  const mainId = thread?.mainId ?? reply!.sessionId;
  const cards = useMemo(() => namedLines(renderers?.data, { mainId, workerId }), [renderers, mainId, workerId]);
  const kept = useReply(replyId, thread !== undefined);
  const quote = reply?.text ?? kept ?? undefined;
  const first = thread === undefined || said === 0;

  const send = async (message: string, files: readonly FileContent[]) => {
    setProblem(undefined);
    // Until its messages are read, a thread can't tell whether this one is the first, which carries the reply.
    if (thread !== undefined && (said === undefined || (first && quote === undefined))) throw new Error("This thread is still loading. Try again in a moment.");
    let to = thread;
    if (to === undefined) {
      // Work is filed by the main conversation (`kit/brief.ts`), so a thread goes without the tool. Set now or never: the state is read-only.
      const made = await flow.createSession({ state: { workerId, disabledTools: ["createTask"] } });
      // Recorded before anything is sent, so the first turn is briefed. If this fails, the session stays:
      // the list may have it, with only the answer lost.
      to = await open({ replyId, workerId, mainId, sessionId: made.id, title: message.split("\n")[0] || (files[0]?.filename ?? "A file"), reply: reply!.text });
      // Another window won, so this session is nobody's.
      if (to.sessionId !== made.id) await client.sessions.delete(made.id).catch(() => undefined);
    } else if (to.closedAt !== null) {
      to = await open({ ...to, reply: quote ?? "" });
    }
    refresh();
    return flow.send("respond", { message: first ? withQuote(quote!, message) : message }, { sessionId: to.sessionId, attachments: [...files], stream: true });
  };

  // The conversation under the sheet listens for the stop keys too, and would stop with this one.
  const stop = useRef(() => {});
  stop.current = () => {
    // A turn that ended meanwhile refuses; there is nothing left to stop.
    for (const turn of turns) if (turn.status === "in_progress") flow.request(turn.id).abort().catch(() => undefined);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "." || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) stop.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Closing folds a thread away, so not while it answers or waits on the user.
  const busy = turns.some((turn) => turn.status === "in_progress" || turn.status === "suspended");
  const closed = thread !== undefined && thread.closedAt !== null;
  return (
    <div className="threads-sheet" data-thread={sessionId}>
      <div className="threads-top">
        {quote === undefined ? null : (
          <details className="threads-quote" open={first}>
            <summary>
              About this reply<span className="threads-gist">{quote.replace(/[*_`#>]/g, "").trim().split("\n")[0]}</span>
            </summary>
            <blockquote>
              <ItemsRenderer lines={[quoted(quote)]} />
            </blockquote>
          </details>
        )}
        {thread !== undefined && !closed && !busy ? (
          <button
            type="button"
            className="threads-quiet"
            onClick={() => {
              // The button goes away, so the focus moves on.
              setFocus(({ n }) => ({ text: "", n: n + 1 }));
              void close({ replyId }).then(refresh, (error: Error) => setProblem(error.message));
            }}
          >
            Close thread
          </button>
        ) : null}
      </div>
      {problem === undefined ? null : <p className="threads-problem" role="alert">{problem}</p>}
      <Chat
        worker={workerId}
        sessionId={sessionId}
        draftId={`threads:${replyId}`}
        placeholder="Message in this thread…"
        empty={
          sessionId === undefined ? (
            <div className="threads-empty">
              <ThreadsIcon />
              <strong>Talk about just this reply</strong>
              <p>Ask a question or change direction here. Your main conversation stays as it is.</p>
            </div>
          ) : null
        }
        about={closed ? "This thread is closed. A new message opens it again." : undefined}
        cards={cards}
        readSent={readSent}
        onLines={onLines}
        onSend={send}
        prefill={focus}
      />
    </div>
  );
}
