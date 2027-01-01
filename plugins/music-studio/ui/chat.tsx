/** A song's own conversation with Producer, beside it: what was said, what Producer is doing, and the box to write in. */
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ApprovalRenderer,
  conversationLines,
  FlowProvider,
  isSendKey,
  ItemsRenderer,
  QuestionRenderer,
  SchemaFormRenderer,
  SelectionRenderer,
  suspensionShape,
  useDraftSend,
  useFlowContext,
  useJumpToLatest,
  useSessionFeed,
  type RendererRegistry,
} from "@flow-state-dev/react";
import { Button, Problem, errorText, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, PRODUCER, toSay, useNow, useTurns, useWorkforce } from "./api";
import { asksUser, did, doing, inOrder, lasting, type Used } from "./steps";

/** What waits for the user is answered here: the page's own card answers only in the teammate's main conversation. */
const CARDS = { approval: ApprovalRenderer, question: QuestionRenderer, selection: SelectionRenderer, form: SchemaFormRenderer } as const;
function Waiting(props: Parameters<typeof ApprovalRenderer>[0]) {
  const Card = CARDS[suspensionShape(props.item) as keyof typeof CARDS] as typeof ApprovalRenderer;
  return (
    <div className="ms-ask">
      <Card {...props} />
    </div>
  );
}
const Retry = createContext<(turn: string) => void>(() => undefined);

/** What Producer did between two messages, as one quiet line. */
function Steps({ items }: { items: readonly unknown[] }) {
  const said = did(items as readonly Used[]);
  return said === "" ? null : <p className="ms-did">{said}</p>;
}
function Failed({ item, line }: { item: { error?: { message?: string }; message?: string }; line?: { requestId: string; retryable?: boolean } }) {
  const retry = useContext(Retry);
  return (
    <div role="alert" className="wsp-note" data-tone="problem">
      <span>Producer didn’t finish. {item.error?.message ?? item.message ?? ""}</span>
      {line?.retryable ? <Button onClick={() => retry(line.requestId)}>Try again</Button> : null}
    </div>
  );
}
const Stopped = () => <p className="ms-did">You stopped it.</p>;

/** Workstation's own way of drawing a conversation, but for what this one says in fewer words. */
function useRenderers(): RendererRegistry {
  const { renderers } = useFlowContext();
  return useMemo(() => ({ ...renderers, suspension: Waiting, error: Failed, stopped: Stopped }) as unknown as RendererRegistry, [renderers]);
}

/** What Producer is doing, and for how long. */
function Working({ items, teammate, since }: { items: readonly Used[]; teammate: boolean; since?: number }) {
  const now = useNow(true);
  return (
    <p className="ms-doing" role="status">
      <span className="ms-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {teammate ? "Waiting for a teammate’s answer" : doing(items)}
      {/* Out of the status, which would be read out each second. */}
      {since === undefined ? null : <span aria-hidden="true">{lasting(now - since)}</span>}
    </p>
  );
}

/** `called` counts the times something on the page called for the box. */
export function Chat({ held, called, onBusy }: { held: Held; called: number; onBusy: (busy: boolean) => void }) {
  const { one } = held;
  const page = useFlowContext();
  const renderers = useRenderers();
  const workforce = useWorkforce();
  const flow = useTeam()?.find((each) => each.id === PRODUCER)?.flow;
  const here = one.chat;
  const feed = useSessionFeed(here);
  const turns = useTurns(here);
  const draft = useDraftSend("music-studio", one.id);
  const [problem, setProblem] = useState<string>();
  /** The first words, which the page sends by itself. */
  const [first, setFirst] = useState<"sending" | "failed">();
  const box = useRef<HTMLTextAreaElement>(null);
  const scroll = useJumpToLatest({ resetKey: here, follow: true });

  // The first answer began before this followed the conversation it is in.
  const early = useRef<Response>(undefined);
  const following = useRef(feed);
  following.current = feed;
  useEffect(() => {
    if (feed === undefined || early.current === undefined) return;
    feed.followResponse(early.current);
    early.current = undefined;
  }, [feed]);
  useEffect(() => {
    if (called > 0) box.current?.focus();
  }, [called]);

  const say = async (words: string) => {
    const response = await held.say(words);
    if (!response.headers.get("content-type")?.includes("text/event-stream")) return;
    if (following.current === undefined) early.current = response;
    else following.current.followResponse(response);
  };
  const begin = (words: string) => {
    setProblem(undefined);
    setFirst("sending");
    say(words).then(
      () => setFirst(undefined),
      (error: unknown) => {
        setFirst("failed");
        setProblem(errorText(error));
      },
    );
  };
  const start = useRef(begin);
  start.current = begin;
  useEffect(() => {
    const words = toSay.get(one.id);
    if (!toSay.delete(one.id)) return;
    start.current(words!);
  }, [one.id]);

  // A turn also stops for another teammate's reply, and goes on by itself. That is nothing for the user to answer.
  const { lines, waits } = useMemo(() => {
    const all = conversationLines(feed?.items ?? [], turns ?? [], { renderers });
    const forTeammate = (line: (typeof all)[number]) => line.kind === "suspension" && !asksUser(line.item);
    return { lines: inOrder(all.filter((line) => !forTeammate(line))), waits: new Set(all.filter(forTeammate).map((line) => line.requestId)) };
  }, [feed?.items, turns, renderers]);
  const last = lines.at(-1);
  const running = (turns ?? []).filter((turn) => turn.status === "in_progress");
  // Any turn can wait, as the user can write on while one does.
  const parked = (turns ?? []).filter((turn) => turn.status === "suspended" && waits.has(turn.id) && !lines.some((line) => line.kind === "suspension" && line.requestId === turn.id && line.resolution === undefined));
  // A turn just sent is on screen before it is listed.
  const arriving = turns !== undefined && last !== undefined && !turns.some((turn) => turn.id === last.requestId);
  const busy = running.length > 0 || parked.length > 0 || arriving || draft.sending || first === "sending";
  useEffect(() => onBusy(busy), [busy, onBusy]);
  const steps = lines.findLast((line) => line.kind === "steps" && line.requestId === last?.requestId && line.ended !== true);
  const using = steps?.kind === "steps" ? (steps.items as readonly Used[]) : [];
  // While its words arrive, they show that it is at work.
  const writing = !using.some((item) => item.status === "in_progress") && lines.some((line) => line.kind === "assistant" && line.streaming === true);

  const send = () => {
    if (!draft.canSend || draft.sending) return;
    setProblem(undefined);
    scroll.sent();
    void draft.submit(say);
  };
  const stop = () => {
    if (here === null) return;
    // Stopping the turns that run leaves those that wait for a teammate.
    Promise.all([workforce.stopTurns(here), ...parked.map((turn) => workforce.stopRun(here, turn.id))]).catch((error: unknown) => setProblem(errorText(error)));
  };
  const loading = here !== null && feed?.items === undefined && !feed?.error;
  const empty = lines.length === 0 && !loading && !busy;
  return (
    <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={flow ?? "agent"} sessionId={here ?? undefined} renderers={renderers}>
      <Retry.Provider value={(turn) => void workforce.retryTurn(here!, turn).catch((error: unknown) => setProblem(errorText(error)))}>
        <section className="ms-chat" aria-label="Producer">
          {/* Read by the keyboard too. */}
          <div ref={scroll.ref} className="ms-lines" tabIndex={0} role="log" aria-label="Conversation with Producer">
            {feed?.hasEarlier ? (
              <Button look="quiet" onClick={() => void feed.loadEarlier()}>
                Show earlier messages
              </Button>
            ) : null}
            {loading ? <p className="ms-soft" role="status">Loading the conversation</p> : null}
            {empty ? (
              <div className="ms-empty">
                <strong>{one.plan === null ? "Tell Producer what you want to hear" : "Work on it with Producer"}</strong>
                <p>{one.plan === null ? "It writes the plan: sound, tempo, chords, sections and lyrics. You see it beside this conversation." : "Say what should be different, or what bothers you in a take. It changes the plan, and you can undo that."}</p>
                {one.plan === null && one.brief !== "" ? <Button onClick={() => begin(one.brief)}>Send “{one.brief.length > 60 ? `${one.brief.slice(0, 57)}…` : one.brief}”</Button> : null}
              </div>
            ) : null}
            {lines.map((line) => (
              <div key={line.id} className="ms-entry" {...(line.kind === "user" ? scroll.mine(line.id) : {})}>
                <ItemsRenderer lines={[line]} toolGroupRenderer={Steps} />
              </div>
            ))}
            {busy && !writing ? <Working items={using} teammate={running.length === 0 && parked.length > 0} since={(running[0] ?? parked[0])?.startedAt} /> : null}
            {feed?.error ? <Problem onRetry={feed.retry}>This conversation couldn’t be read.</Problem> : null}
          </div>
          <form
            className="ms-write"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            {scroll.atEnd ? null : (
              <Button className="ms-latest" onClick={scroll.jump}>
                Jump to latest
              </Button>
            )}
            {(draft.failure ?? problem) === undefined ? null : <Problem>{draft.failure ?? problem}</Problem>}
            <div className="ms-box">
              <textarea
                ref={box}
                className="wsp-field"
                aria-label="Message to Producer"
                placeholder={one.plan === null ? "What should it sound like?" : "What should be different?"}
                rows={1}
                value={draft.text}
                onChange={(event) => draft.setText(event.target.value)}
                onKeyDown={(event) => {
                  if (!isSendKey(event, { enterSends: true })) return;
                  event.preventDefault();
                  send();
                }}
              />
              {busy && !draft.canSend ? (
                <Button aria-label="Stop" title="Stop Producer" disabled={running.length === 0 && parked.length === 0} onClick={stop}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />
                  </svg>
                </Button>
              ) : (
                <Button type="submit" look="primary" aria-label="Send to Producer" title="Send to Producer" disabled={!draft.canSend || draft.sending}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />
                  </svg>
                </Button>
              )}
            </div>
          </form>
        </section>
      </Retry.Provider>
    </FlowProvider>
  );
}
