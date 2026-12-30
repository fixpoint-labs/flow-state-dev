/**
 * One thread, in the plugin's sheet: the reply it is about, folded at the top, the conversation, and
 * its own composer. Its session is made with the first message, so closing an unsent one leaves nothing.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { createClient, viewRef } from "@flow-state-dev/client";
import {
  ApprovalRenderer,
  conversationLines,
  FlowProvider,
  interruptChordLabel,
  isSendKey,
  ItemsRenderer,
  QuestionRenderer,
  SchemaFormRenderer,
  SelectionRenderer,
  suspensionShape,
  useDraftSend,
  useFlowContext,
  useSessionFeed,
  useView,
  type ItemLine,
  type RendererRegistry,
} from "@flow-state-dev/react";
import "./threads.css";
import { readItem, useNames, useReply, useThreadAction, useThreads, WORKER_FLOW, type Reply, type Thread } from "./api";
import { NotYet, ThreadsIcon } from "./parts";
import { withoutQuote, withQuote } from "./quote";

const TURNS = viewRef("workforce-roster", "sessionTurns");

/** What waits on the user, answered here. The page's own card answers only in the main conversation. */
const CARDS = { approval: ApprovalRenderer, question: QuestionRenderer, selection: SelectionRenderer, form: SchemaFormRenderer } as const;
function Waiting(props: Parameters<typeof ApprovalRenderer>[0]) {
  const Card = CARDS[suspensionShape(props.item) as keyof typeof CARDS] as typeof ApprovalRenderer;
  return <Card {...props} />;
}

type Told = { value: { to?: unknown; from?: string; inReplyTo?: string } };
type Drawn = ComponentType<{ item: Told }>;
/** Workstation's lines for a message sent and one received, with the main conversation and teammates named: it knows them only by id here. */
function namedLines(drawn: RendererRegistry["data"], thread: { mainId: string; workerId: string } | undefined, names: Record<string, string>) {
  const as = (type: string, change: (value: Told["value"]) => Told["value"]) => {
    const Line = (drawn as Record<string, Drawn> | undefined)?.[type];
    return Line === undefined ? {} : { [type]: ({ item, ...rest }: { item: Told }) => <Line {...rest} item={{ ...item, value: change(item.value) }} /> };
  };
  const named = (id: string) => names[id] ?? id;
  return {
    ...as("workforce:sent", (value) => {
      if (typeof value.to === "string") return { ...value, to: named(value.to) };
      if ((value.to as { session?: string } | undefined)?.session !== thread?.mainId) return value;
      // What arrives there is the user's line (`kit/brief.ts`), not the words the teammate sent.
      return { ...value, to: "your main conversation", text: "only what you typed goes there" };
    }),
    // The teammate's reply to itself is its main conversation's.
    ...as("workforce:received", (value) => ({ ...value, from: value.from === thread?.workerId && value.inReplyTo !== undefined ? "Your main conversation" : named(value.from ?? "") })),
  };
}

/** "createTask" as "Create task". */
const plain = (tool: string) => tool.replace(/([a-z])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`).replace(/^./, (first) => first.toUpperCase());

/** What the teammate did between two messages: one quiet line that opens to the tools it used. A question is its card, so it isn't listed. */
function Steps({ items }: { items: readonly { type: string; blockName?: string }[] }) {
  const used = items.flatMap((item) => (item.type === "tool_output" && item.blockName !== undefined ? [item.blockName] : [])).filter((name) => name !== "askUser");
  if (used.length === 0) return null;
  return (
    <details className="threads-steps">
      <summary>{used.length === 1 ? "Used a tool" : `Used ${used.length} tools`}</summary>
      <p>{used.map(plain).join(", ")}</p>
    </details>
  );
}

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
  const page = useFlowContext();
  const client = useMemo(
    () => createClient({ userId: page.userId!, baseUrl: page.baseUrl ?? "", apiPath: page.apiPath, fetcher: page.fetcher }),
    [page.userId, page.baseUrl, page.apiPath, page.fetcher],
  );
  const flow = client.flow(WORKER_FLOW);
  const open = useThreadAction("open");
  const close = useThreadAction("close");
  const sessionId = thread?.sessionId;
  const feed = useSessionFeed(sessionId);
  const turns = (useView(TURNS, { sessionId } as never, { enabled: sessionId !== undefined, pollIntervalMs: 2_000 }).value ?? []) as readonly { id: string; status: string; startedAt: number }[];
  const draft = useDraftSend("threads", replyId);
  const [problem, setProblem] = useState<string>();

  const names = useNames();
  const { mainId, workerId } = thread ?? {};
  const renderers = useMemo(() => {
    const told = namedLines(page.renderers?.data, mainId === undefined ? undefined : { mainId, workerId: workerId! }, JSON.parse(names));
    return { ...page.renderers, suspension: Waiting, data: { ...page.renderers?.data, ...told } } as RendererRegistry;
  }, [page.renderers, mainId, workerId, names]);
  const lines = useMemo(
    () =>
      conversationLines(feed?.items ?? [], turns as never, { renderers }).map((line): ItemLine =>
        line.kind === "user" ? { ...line, item: { ...line.item, content: line.item.content.map((part) => (part.type === "output_text" ? { ...part, text: withoutQuote(part.text) } : part)) } } : line,
      ),
    [feed?.items, turns, renderers],
  );
  const kept = useReply(replyId, thread !== undefined);
  const quote = reply?.text ?? kept ?? undefined;
  const first = lines.length === 0;
  // Until its messages are read, a thread can't tell whether its next one is the first, which carries the reply.
  const ready = thread === undefined || (feed?.items !== undefined && (!first || quote !== undefined));

  // The first message's answer can start before this sheet follows the session it went to.
  const early = useRef<{ sessionId: string; response: Response } | undefined>(undefined);
  useEffect(() => {
    if (feed === undefined || early.current?.sessionId !== feed.sessionId) return;
    feed.followResponse(early.current.response);
    early.current = undefined;
  }, [feed]);

  const send = () =>
    ready &&
    void draft.submit(async (message) => {
      setProblem(undefined);
      let to = thread;
      if (to === undefined) {
        const { text, sessionId: mainId, workerId } = reply!;
        // Work is filed by the main conversation (`kit/brief.ts`), so a thread goes without the tool. Set now or never: the state is read-only.
        const made = await flow.createSession({ state: { workerId, disabledTools: ["createTask"] } });
        // Recorded before anything is sent, so the first turn is briefed. If this fails, the session stays:
        // the list may have it, with only the answer lost.
        to = await open({ replyId, workerId, mainId, sessionId: made.id, title: message.split("\n")[0]!, reply: text });
        // Another window won, so this session is nobody's.
        if (to.sessionId !== made.id) await client.sessions.delete(made.id).catch(() => undefined);
      } else if (to.closedAt !== null) {
        to = await open({ ...to, reply: quote ?? "" });
      }
      refresh();
      const response = await flow.send("respond", { message: first && quote !== undefined ? withQuote(quote, message) : message }, { sessionId: to.sessionId, stream: true });
      if (!response.ok) throw new Error("Your message wasn't sent. Try again.");
      if (feed?.sessionId === to.sessionId) feed.followResponse(response);
      else early.current = { sessionId: to.sessionId, response };
    });

  const box = useRef<HTMLTextAreaElement>(null);
  const running = turns.filter((turn) => turn.status === "in_progress");
  const stop = () => {
    // A turn that ended meanwhile refuses; there is nothing left to stop.
    for (const turn of running) flow.request(turn.id).abort().catch(() => undefined);
  };
  // The page listens for the stop keys too, and would stop the conversation under the sheet.
  const onStopKeys = useRef(stop);
  onStopKeys.current = stop;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "." || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onStopKeys.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Closing folds a thread away, so not while it answers or waits on the user.
  const busy = turns.some((turn) => turn.status === "in_progress" || turn.status === "suspended");
  const closed = thread !== undefined && thread.closedAt !== null;
  return (
    <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={WORKER_FLOW} renderers={renderers}>
      <div className="threads-sheet" data-thread={sessionId}>
        {feed?.hasEarlier ? (
          <button type="button" className="threads-quiet" onClick={() => void feed.loadEarlier()}>
            Show earlier messages
          </button>
        ) : quote === undefined ? null : (
          <details className="threads-quote" open={first}>
            <summary>
              About this reply<span className="threads-gist">{quote.replace(/[*_`#>]/g, "").trim().split("\n")[0]}</span>
            </summary>
            <blockquote>
              <ItemsRenderer lines={[quoted(quote)]} />
            </blockquote>
          </details>
        )}
        <div className="threads-lines">
          {ready || feed?.error ? null : (
            <p className="threads-note" role="status">
              Loading this thread…
            </p>
          )}
          <ItemsRenderer lines={lines} toolGroupRenderer={Steps} />
          {running.length > 0 && lines.at(-1)?.kind !== "assistant" ? (
            <p className="threads-answering" role="status">
              Answering…
            </p>
          ) : null}
          {sessionId === undefined ? (
            <div className="threads-empty">
              <ThreadsIcon />
              <strong>Talk about just this reply</strong>
              <p>Ask a question or change direction here. Your main conversation stays as it is.</p>
            </div>
          ) : null}
          {feed?.error ? (
            <p className="threads-problem" role="alert">
              This thread couldn't be read.{" "}
              <button type="button" className="threads-quiet" onClick={feed.retry}>
                Retry
              </button>
            </p>
          ) : null}
        </div>
        <div className="threads-foot">
          {closed ? <p className="threads-note">This thread is closed. A new message opens it again.</p> : null}
          <textarea
            ref={box}
            aria-label="Message in this thread"
            placeholder="Message in this thread…"
            autoFocus
            rows={2}
            value={draft.text}
            onChange={(event) => draft.setText(event.target.value)}
            onKeyDown={(event) => {
              if (!isSendKey(event, { enterSends: true })) return;
              event.preventDefault();
              send();
            }}
          />
          <div className="threads-actions">
            {thread !== undefined && !closed && !busy ? (
              <button
                type="button"
                className="threads-quiet"
                onClick={() => {
                  // The button goes away, so the focus moves on.
                  box.current?.focus();
                  void close({ replyId }).then(refresh, (error: Error) => setProblem(error.message));
                }}
              >
                Close thread
              </button>
            ) : null}
            <span className="threads-gap" />
            {running.length > 0 ? (
              <button
                type="button"
                title={`Stop (${interruptChordLabel()})`}
                onClick={() => {
                  box.current?.focus();
                  stop();
                }}
              >
                Stop
              </button>
            ) : null}
            {running.length > 0 && !draft.canSend ? null : (
              <button type="button" data-primary disabled={!ready || !draft.canSend || draft.sending} onClick={send}>
                Send
              </button>
            )}
          </div>
          {(draft.failure ?? problem) !== undefined ? <p className="threads-problem" role="alert">{draft.failure ?? problem}</p> : null}
        </div>
      </div>
    </FlowProvider>
  );
}
