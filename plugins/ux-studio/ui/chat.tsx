/** A brainstorm's own conversation with UX Studio, beside it: what was said, with its pictures, what UX Studio is doing, each set where it was asked for, and the box to write in. */
import type { FileContent } from "@flow-state-dev/core/items";
import { type ComponentType, createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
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
  type ItemLine,
  type RendererRegistry,
} from "@flow-state-dev/react";
import { FILED_TASK_DATA_TYPE, TASK_RESULT_DATA_TYPE } from "@flow-state-dev/workforce/browser";
import { Button, Problem, errorText, useTeam, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { DESIGNER, type Held, type RoundState, roundState, useCoders, useNow, usePicture, useTasks, useTurns, useWorkforce } from "./api";
import { fileOf, Sent, Strip, usePictures } from "./attach";
import { Picture } from "./pictures";
import { type Idea, ideaOf, type Round } from "./rules";
import { asksUser, aboutIdea, did, doing, inOrder, lasting, readAbout, type Used } from "./steps";
import { since } from "./words";

export interface ChatProps {
  readonly held: Held;
  /** The idea on screen, which what the user writes is about. */
  readonly idea?: Idea;
  /** Counts the times something on the page called for the box. */
  readonly called: number;
  /** Put a set on screen. */
  readonly onSet: (key: string) => void;
  readonly openTask: WorkstationLinks["openTask"];
}

/** What waits for the user is answered here: the page's own card answers only in the teammate's main conversation. */
const CARDS = { approval: ApprovalRenderer, question: QuestionRenderer, selection: SelectionRenderer, form: SchemaFormRenderer } as const;
function Waiting(props: Parameters<typeof ApprovalRenderer>[0]) {
  const Card = CARDS[suspensionShape(props.item) as keyof typeof CARDS] as typeof ApprovalRenderer;
  return (
    <div className="ux-ask">
      <Card {...props} />
    </div>
  );
}

type Shown = Pick<ChatProps, "held" | "onSet" | "openTask"> & {
  /** How Workstation draws each kind of line. */
  readonly lines: Readonly<Record<string, unknown>> | undefined;
  readonly retry: (turn: string) => void;
};
const Around = createContext<Shown | undefined>(undefined);

const STATE: Readonly<Record<RoundState, string>> = {
  starting: "Handing it over",
  lost: "It never started",
  stuck: "It never started",
  waiting: "Waiting to start",
  working: "Being drawn",
  asks: "It has a question for you",
  pictures: "Taking pictures of the ideas",
  missing: "Its ideas didn’t arrive",
};
type TaskItem = { value: { taskId?: string } };
/** The set that task `id` draws. `undefined` when it draws none, `null` until that is known. */
function useSetOf(id: string | undefined): Round | undefined | null {
  const { one } = useContext(Around)!.held;
  const taskOf = useTasks();
  const known = one.rounds.find((round) => round.task?.taskId === id || taskOf?.(round.key)?.taskId === id);
  return known ?? (taskOf === undefined ? null : undefined);
}
/** Workstation's own line for a task that draws no set. */
function Own({ of, ...props }: { of: string; item: TaskItem }) {
  const Line = useContext(Around)!.lines?.[of] as ComponentType<{ item: TaskItem }> | undefined;
  return Line === undefined ? null : <Line {...props} />;
}

/** A set, where it was asked for: how it goes, then its ideas. One line from beginning to end. */
function SetLine(props: { item: TaskItem }) {
  const { held, onSet, openTask } = useContext(Around)!;
  const { one } = held;
  const round = useSetOf(props.item.value.taskId);
  const taskOf = useTasks();
  const drawing = round?.endedAt === null;
  const now = useNow(drawing);
  if (round === undefined) return <Own of={FILED_TASK_DATA_TYPE} {...props} />;
  if (round === null) return null;
  const task = taskOf?.(round.key);
  const state = roundState(round, task, taskOf !== undefined, held.busy === "set", now);
  const many = round.ideas.length;
  return (
    <div className="ux-made">
      <button type="button" onClick={() => onSet(round.key)}>
        <span>
          <strong>Set {round.n}</strong>
          {drawing ? `${STATE[state]}${state === "working" ? `, ${since(now - round.at)}` : ""}` : round.failed !== null ? "It didn’t come" : `${many} ${many === 1 ? "idea" : "ideas"}`}
        </span>
        {many === 0 ? null : (
          <span className="ux-made-ideas">
            {round.ideas.map((idea) => (
              <Picture key={idea.id} brainstorm={one.id} of={idea.noPicture === null ? idea.id : null} alt={idea.title} size={one.screens.find((each) => each.id === idea.screen)!.size} top none="" />
            ))}
          </span>
        )}
      </button>
      {!drawing || task === undefined ? null : <Button onClick={() => openTask(task)}>{state === "asks" ? "Answer it" : "Open"}</Button>}
    </div>
  );
}
/** The end of a task. A set's own line says it already. */
const EndLine = (props: { item: TaskItem }) => (useSetOf(props.item.value.taskId) === undefined ? <Own of={TASK_RESULT_DATA_TYPE} {...props} /> : null);

/** Ideas UX Studio marked to build, with the button that has them built. */
function ChosenLine({ item }: { item: { value: { ideas: readonly string[] } } }) {
  const { held } = useContext(Around)!;
  const { coder } = useCoders();
  const { one, busy } = held;
  const ideas = item.value.ideas.flatMap((id) => ideaOf(one, id) ?? []);
  if (ideas.length === 0) return null;
  const waits = ideas.every((idea) => one.chosen.includes(idea.id));
  const built = ideas.every((idea) => one.builds.some((build) => build.ideas.includes(idea.id)));
  return (
    <div className="ux-made">
      <span>
        <strong>{waits ? "Chosen to build" : built ? "Handed over to be built" : "Was chosen to build"}</strong>
        <span>{ideas.map((idea) => idea.title).join(", ")}</span>
      </span>
      {waits ? (
        <Button disabled={busy !== undefined || coder === undefined} onClick={() => void held.build({ ideas: ideas.map((idea) => idea.id), note: "", coder: coder!.id })}>
          {busy === "build" ? "Handing it over…" : ideas.length === 1 ? "Build it" : `Build ${ideas.length} ideas`}
        </Button>
      ) : null}
    </div>
  );
}

/** What UX Studio did between two messages, as one quiet line. */
function Steps({ items }: { items: readonly unknown[] }) {
  const said = did(items as readonly Used[]);
  return said === "" ? null : <p className="ux-did">{said}</p>;
}

function Failed({ item, line }: { item: { error?: { message?: string }; message?: string }; line?: { requestId: string; retryable?: boolean } }) {
  const { retry } = useContext(Around)!;
  const why = item.error?.message ?? item.message ?? "";
  return (
    <div role="alert" className="wsp-note" data-tone="problem">
      <span>UX Studio didn’t finish. {why}</span>
      {line?.retryable ? <Button onClick={() => retry(line.requestId)}>Try again</Button> : null}
    </div>
  );
}
const Stopped = () => <p className="ux-did">You stopped it.</p>;

/** Workstation's own way of drawing a conversation, but for what this one says in fewer words. */
function useRenderers(): RendererRegistry {
  const { renderers } = useFlowContext();
  return useMemo(() => ({ ...renderers, suspension: Waiting, error: Failed, stopped: Stopped, data: { ...renderers?.data, [FILED_TASK_DATA_TYPE]: SetLine, [TASK_RESULT_DATA_TYPE]: EndLine, "ux-studio:chosen": ChosenLine } }) as unknown as RendererRegistry, [renderers]);
}

/** What UX Studio is doing, and for how long. */
function Working({ items, teammate, since }: { items: readonly Used[]; teammate: boolean; since?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="ux-doing" role="status">
      <span className="ux-dots" aria-hidden="true">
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

type UserLine = Extract<ItemLine, { kind: "user" }>;
/** What the user sent: the idea it was about, its pictures and the words. */
function Mine({ line, held }: { line: UserLine; held: Held }) {
  let idea: string | undefined;
  const content = line.item.content.map((part) => {
    if (part.type !== "output_text") return part;
    const read = readAbout(part.text);
    idea ??= read.idea;
    return { ...part, text: read.words };
  });
  const title = idea === undefined ? undefined : ideaOf(held.one, idea)?.title;
  const files = content.filter((part) => part.type === "file");
  const words = content.some((part) => "text" in part && typeof part.text === "string" && part.text.trim() !== "");
  return (
    <>
      {title === undefined ? null : <span className="ux-soft">About “{title}”</span>}
      {files.length === 0 ? null : (
        <span className="ux-sents">
          {files.map((file, at) => (
            <Sent key={at} file={file as FileContent} />
          ))}
        </span>
      )}
      {words ? <ItemsRenderer lines={[{ ...line, item: { ...line.item, content: content.filter((part) => part.type !== "file") } }]} /> : null}
    </>
  );
}

export function Chat({ held, idea, called, onSet, openTask }: ChatProps) {
  const { one } = held;
  const page = useFlowContext();
  const renderers = useRenderers();
  const workforce = useWorkforce();
  const flow = useTeam()?.find((each) => each.id === DESIGNER)?.flow;
  const here = one.chat;
  const feed = useSessionFeed(here);
  const turns = useTurns(here);
  const pictures = usePictures((data, filename) => workforce.upload(DESIGNER, { data, mediaType: data.type, filename }));
  const draft = useDraftSend("ux-studio", one.id, pictures);
  // What is on screen: the idea, or the app as it is now. UX Studio sees it only when the user shows it.
  const now = one.screens.at(-1);
  const shown = idea === undefined ? now?.id : idea.noPicture === null ? idea.id : undefined;
  const onScreen = usePicture(one.id, shown ?? null);
  const nameOnScreen = idea?.title ?? now?.label ?? "";
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // It follows, as pictures and sets grow after they are drawn.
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
  const busy = running.length > 0 || parked.length > 0 || arriving || draft.sending;
  const steps = lines.findLast((line) => line.kind === "steps" && line.requestId === last?.requestId && line.ended !== true);
  const using = steps?.kind === "steps" ? (steps.items as readonly Used[]) : [];
  // While its words arrive, they show that it is at work.
  const writing = !using.some((item) => item.status === "in_progress") && lines.some((line) => line.kind === "assistant" && line.streaming === true);

  const send = () => {
    if (!draft.canSend || draft.sending) return;
    setProblem(undefined);
    scroll.sent();
    void draft.submit(async (message, files) => {
      const response = await held.say(aboutIdea(message, idea?.id), files, pictures.behind(files));
      if (!response.headers.get("content-type")?.includes("text/event-stream")) return;
      if (following.current === undefined) early.current = response;
      else following.current.followResponse(response);
    });
  };
  const stop = () => {
    if (here === null) return;
    // Stopping the turns that run leaves those that wait for a teammate.
    Promise.all([workforce.stopTurns(here), ...parked.map((turn) => workforce.stopRun(here, turn.id))]).catch((error: unknown) => setProblem(errorText(error)));
  };
  // A conversation beneath a full window listens for the stop keys too, and would stop itself.
  const onStop = useRef(stop);
  onStop.current = stop;
  useEffect(() => {
    if (!busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "." || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) onStop.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy]);

  const around: Shown = { held, onSet, openTask, lines: page.renderers?.data as Shown["lines"], retry: (turn) => void workforce.retryTurn(here!, turn).catch((error: unknown) => setProblem(errorText(error))) };
  const loading = here !== null && feed?.items === undefined && !feed?.error;
  return (
    <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={flow ?? "agent"} sessionId={here ?? undefined} renderers={renderers}>
      <Around.Provider value={around}>
        <section
          className="ux-chat"
          aria-label="UX Studio"
          onDragOver={(event) => (event.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => (event.preventDefault(), setOver(false), pictures.add([...event.dataTransfer.files]))}
        >
          <div
            ref={scroll.ref}
            className="ux-lines"
            // Read by the keyboard too.
            tabIndex={0}
            role="log"
            aria-label="Conversation with UX Studio"
          >
            {feed?.hasEarlier ? (
              <Button look="quiet" onClick={() => void feed.loadEarlier()}>
                Show earlier messages
              </Button>
            ) : null}
            {loading ? <p className="ux-soft" role="status">Loading the conversation</p> : null}
            {lines.length === 0 && !loading && !busy ? <Empty /> : null}
            {lines.map((line) =>
              line.kind === "user" ? (
                <div key={line.id} className="ux-mine" {...scroll.mine(line.id)}>
                  <Mine line={line} held={held} />
                </div>
              ) : (
                <ItemsRenderer key={line.id} lines={[line]} toolGroupRenderer={Steps} />
              ),
            )}
            {busy && !writing ? <Working items={using} teammate={running.length === 0 && parked.length > 0} since={(running[0] ?? parked[0])?.startedAt} /> : null}
            {feed?.error ? <Problem onRetry={feed.retry}>This conversation couldn’t be read.</Problem> : null}
          </div>
          <form
            className="ux-write"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            {scroll.atEnd ? null : (
              <Button className="ux-latest" onClick={scroll.jump}>
                Jump to latest
              </Button>
            )}
            {(draft.failure ?? problem) === undefined ? null : <Problem>{draft.failure ?? problem}</Problem>}
            {pictures.refusals.map((why) => (
              <Problem key={why}>{why}</Problem>
            ))}
            <div className="ux-box" data-over={over || undefined}>
              <Strip pictures={pictures} />
              {idea === undefined ? null : (
                <span className="ux-about" title="What you write is about the idea on screen.">
                  {idea.title}
                </span>
              )}
              <textarea
                ref={box}
                className="wsp-field"
                aria-label="Message to UX Studio"
                placeholder={idea === undefined ? "What do you think?" : "What should change?"}
                rows={1}
                value={draft.text}
                onChange={(event) => draft.setText(event.target.value)}
                onPaste={(event) => {
                  const files = [...event.clipboardData.files];
                  if (files.length === 0) return;
                  event.preventDefault();
                  // Another part of the page takes pictures too.
                  event.stopPropagation();
                  pictures.add(files);
                }}
                onKeyDown={(event) => {
                  if (!isSendKey(event, { enterSends: true })) return;
                  event.preventDefault();
                  send();
                }}
              />
              <Button look="quiet" aria-label="Add pictures" title="Add pictures" onClick={() => picker.current?.click()}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M8 3.2v9.6M3.2 8h9.6" />
                </svg>
              </Button>
              {typeof onScreen !== "string" ? null : (
                <Button
                  look="quiet"
                  aria-label={`Show UX Studio this picture: ${nameOnScreen}`}
                  title={`Show UX Studio this picture: ${nameOnScreen}`}
                  disabled={pictures.files.some((file) => file.own === shown)}
                  onClick={() => pictures.add([fileOf(onScreen, nameOnScreen)], shown)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z" />
                    <circle cx="8" cy="8" r="1.9" />
                  </svg>
                </Button>
              )}
              <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(event) => (pictures.add([...(event.target.files ?? [])]), (event.target.value = ""))} />
              {busy && !draft.canSend ? (
                <Button aria-label="Stop" title="Stop UX Studio" disabled={running.length === 0 && parked.length === 0} onClick={stop}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />
                  </svg>
                </Button>
              ) : (
                <Button type="submit" look="primary" aria-label="Send to UX Studio" title="Send to UX Studio" disabled={!draft.canSend || draft.sending}>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />
                  </svg>
                </Button>
              )}
            </div>
          </form>
        </section>
      </Around.Provider>
    </FlowProvider>
  );
}

const Empty = () => (
  <div className="ux-empty">
    <strong>Talk it through with UX Studio</strong>
    <p>Say what you like, what should be different, or send a picture of what you mean. New sets show up beside this conversation.</p>
  </div>
);
