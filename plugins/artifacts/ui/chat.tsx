/** An artifact's own conversation with Maker, beside it: what was said, what Maker is doing, each version where it was made, and the box to write in. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { MAKER, takeEarly, useCoding, useNames, useStart, useTurns, useWorkforce } from "./api";
import { exactly, when } from "./bits";
import { isCoder, type Artifact } from "./rules";
import SavedCard from "./saved-card";
import { asksUser, did, doing, fromVersion, inOrder, lasting, readFrom, type Used } from "./steps";

/** Words something on the page put in the box, for the user to go on with. Each has a new `n`. */
export interface Asked {
  readonly text: string;
  readonly n: number;
}
export interface ChatProps {
  /** The conversation. None until the first words are sent. */
  readonly session?: string;
  /** What it is about, once that is made. */
  readonly artifact?: Artifact;
  /** The version on screen, when that isn't the newest. */
  readonly older?: number;
  readonly hint: string;
  readonly asked: Asked;
  /** Put the version `n` on screen, or what changed in it. */
  readonly onVersion: (n: number) => void;
  readonly onChanges: (n: number) => void;
  /** Maker saved something this page hasn't read yet. */
  readonly onSaved: () => void;
  /** Opens a task as Workstation does. */
  readonly openTask?: WorkstationLinks["openTask"];
  /** Something was sent, so what comes next is about the newest version. */
  readonly onSent: () => void;
}

/** What waits for the user is answered here: the page's own card answers only in the teammate's main conversation. */
const CARDS = { approval: ApprovalRenderer, question: QuestionRenderer, selection: SelectionRenderer, form: SchemaFormRenderer } as const;
function Waiting(props: Parameters<typeof ApprovalRenderer>[0]) {
  const Card = CARDS[suspensionShape(props.item) as keyof typeof CARDS] as typeof ApprovalRenderer;
  return (
    <div className="af-ask">
      <Card {...props} />
    </div>
  );
}

type Shown = Pick<ChatProps, "artifact" | "older" | "onVersion" | "onChanges" | "onSaved" | "openTask"> & {
  readonly retry: (turn: string) => void;
  /** How each task that ended here did, by its id. */
  readonly endings: ReadonlyMap<string, string>;
  /** Workstation's own lines. */
  readonly lines?: Readonly<Record<string, unknown>>;
};
const Around = createContext<Shown | undefined>(undefined);

/** Where Maker saved a version: one line that puts it on screen. */
function VersionLine({ item }: { item: { value: { id: string; version: number } } }) {
  const { artifact, older, onVersion, onChanges, onSaved } = useContext(Around)!;
  const { id, version } = item.value;
  const unread = artifact === undefined || (artifact.id === id && artifact.versions.at(-1)!.n < version);
  const read = useRef(onSaved);
  read.current = onSaved;
  useEffect(() => {
    if (unread) read.current();
  }, [unread]);
  // Something else, made here all the same, is the card it is in every conversation.
  if (artifact !== undefined && artifact.id !== id) return <SavedCard item={item} />;
  const saved = artifact?.versions.find((one) => one.n === version);
  if (saved === undefined) return <p className="af-quiet">Version {version}{unread ? "" : ", which isn’t kept any more"}</p>;
  return (
    <div className="af-made" data-on={(older ?? artifact!.versions.at(-1)!.n) === version || undefined}>
      <button type="button" title={exactly(saved.at)} onClick={() => onVersion(version)}>
        <strong>Version {version}</strong>
        {saved.note === "" ? null : <span>{saved.note}</span>}
      </button>
      {artifact!.versions[0]!.n === version ? null : (
        <button type="button" className="af-link" aria-label={`See what changed in version ${version}`} onClick={() => onChanges(version)}>
          See what changed
        </button>
      )}
    </div>
  );
}

interface TaskItem {
  readonly value: { readonly taskId: string; readonly assignee?: string; readonly from?: string };
}
/** Workstation's own line for a task no coding agent has. */
function Own({ of, item }: { of: string; item: TaskItem }) {
  const Line = useContext(Around)!.lines?.[of] as ((props: { item: TaskItem }) => ReactNode) | undefined;
  return Line === undefined ? null : <Line item={item} />;
}
const ENDED: Readonly<Record<string, string>> = { completed: "Finished", errored: "Didn’t finish", cancelled: "Stopped" };
/** What Maker gave a coding agent to make, in one line from beginning to end. What came of it is the version's own line. */
function HandedLine({ item }: { item: TaskItem }) {
  const { endings, openTask } = useContext(Around)!;
  const names = useNames();
  const { taskId, assignee } = item.value;
  const ending = endings.get(taskId);
  const { work: coding, answered } = useCoding();
  const task = coding.find((one) => one.taskId === taskId);
  const on = ending === undefined && task !== undefined && task.state !== "failed";
  const now = useClock(on);
  if (!isCoder(assignee)) return <Own of={FILED_TASK_DATA_TYPE} item={item} />;
  const said = ending !== undefined ? ENDED[ending] : task === undefined ? "" : task.state === "failed" ? ENDED.errored : task.state === "waiting" ? "Has a question for you" : task.state === "queued" ? "Waiting to start" : `Making it, ${lasting(now - task.at)}`;
  return (
    <div className="af-made" data-on={on || undefined}>
      <span>
        <strong>{names(assignee!)}</strong>
        <span>{said}</span>
      </span>
      {task === undefined || openTask === undefined ? null : <Button disabled={!answered} onClick={() => openTask({ sessionId: task.sessionId, taskId })}>{task.state === "waiting" ? "Answer it" : "Open"}</Button>}
    </div>
  );
}
/** The end of a task. A coding agent's own line says it already. */
const EndLine = ({ item }: { item: TaskItem }) => (isCoder(item.value.from) ? null : <Own of={TASK_RESULT_DATA_TYPE} item={item} />);

/** What Maker did between two messages, as one quiet line. */
function Steps({ items }: { items: readonly unknown[] }) {
  const said = did(items as readonly Used[]);
  return said === "" ? null : <p className="af-did">{said}</p>;
}

function Failed({ item, line }: { item: { error?: { message?: string }; message?: string }; line?: { requestId: string; retryable?: boolean } }) {
  const { retry } = useContext(Around)!;
  const why = item.error?.message ?? item.message ?? "";
  return (
    <div role="alert" className="wsp-note" data-tone="problem">
      <span>Maker didn’t finish. {why}</span>
      {line?.retryable ? <Button onClick={() => retry(line.requestId)}>Try again</Button> : null}
    </div>
  );
}
const Stopped = () => <p className="af-did">You stopped it.</p>;

/** Workstation's own way of drawing a conversation, but for what this one says in fewer words. */
function useRenderers(): RendererRegistry {
  const { renderers } = useFlowContext();
  return useMemo(() => ({ ...renderers, suspension: Waiting, error: Failed, stopped: Stopped, data: { ...renderers?.data, "artifacts:saved": VersionLine, [FILED_TASK_DATA_TYPE]: HandedLine, [TASK_RESULT_DATA_TYPE]: EndLine } }) as unknown as RendererRegistry, [renderers]);
}

/** The time, each second while `on`. */
function useClock(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** What Maker is doing, and for how long. */
function Working({ items, teammate, since }: { items: readonly Used[]; teammate: boolean; since?: number }) {
  const now = useClock(true);
  return (
    <p className="af-now" role="status">
      <span className="af-dots" aria-hidden="true">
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

/** The user's words alone. The version they are about is a line over them. */
const worded = (line: ItemLine): ItemLine =>
  line.kind !== "user" ? line : { ...line, item: { ...line.item, content: line.item.content.map((part) => (part.type !== "output_text" ? part : { ...part, text: ((one) => (one.older === undefined ? one.words : `Version ${one.older}: ${one.words}`))(readFrom(part.text)) })) } };

export function Chat({ session, artifact, older, hint, asked, onVersion, onChanges, onSaved, onSent, openTask }: ChatProps) {
  const page = useFlowContext();
  const renderers = useRenderers();
  const workforce = useWorkforce();
  const start = useStart();
  const flow = useTeam()?.find((one) => one.id === MAKER)?.flow;
  /** The conversation just opened, until the artifact itself names it. */
  const [opened, setOpened] = useState<string>();
  const here = session ?? opened;
  const feed = useSessionFeed(here);
  const turns = useTurns(here);
  // The same box while what it is about gets made or its conversation opens.
  const [about] = useState(artifact?.id ?? session ?? "");
  const draft = useDraftSend("artifacts", about);
  const [problem, setProblem] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  const scroll = useJumpToLatest({ resetKey: here ?? null });

  // The first answer began before this followed the conversation it is in.
  useEffect(() => {
    if (feed === undefined) return;
    const response = takeEarly(feed.sessionId);
    if (response !== undefined) feed.followResponse(response);
  }, [feed]);

  // Words from the page go after what the user wrote already.
  const { text, setText } = draft;
  const words = useRef(text);
  words.current = text;
  useEffect(() => {
    if (asked.n === 0) return;
    if (asked.text !== "") setText(words.current.trim() === "" ? asked.text : `${words.current.trimEnd()}\n${asked.text}`);
    box.current?.focus();
  }, [asked, setText]);
  useEffect(() => {
    const node = box.current;
    if (node !== null && document.activeElement === node && asked.n > 0) node.setSelectionRange(node.value.length, node.value.length);
    // Once the words are in the box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked.n, text === ""]);

  // A turn also stops for another teammate's reply, and goes on by itself. That is nothing for the user to answer.
  const { lines, waits } = useMemo(() => {
    const all = conversationLines(feed?.items ?? [], turns ?? [], { renderers });
    const forTeammate = (line: (typeof all)[number]) => line.kind === "suspension" && !asksUser(line.item);
    return { lines: inOrder(all.filter((line) => !forTeammate(line))).map(worded), waits: new Set(all.filter(forTeammate).map((line) => line.requestId)) };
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
    void draft.submit(async (message) => {
      const words = fromVersion(message, older);
      if (here === undefined) setOpened(await start(words, artifact));
      else {
        const response = await workforce.send(here, words, { stream: true });
        if (response.headers.get("content-type")?.includes("text/event-stream")) feed?.followResponse(response);
      }
      onSent();
    });
  };
  const stop = () => {
    if (here === undefined) return;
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

  const endings = useMemo(() => new Map((feed?.items ?? []).flatMap((item) => (item.type === "data" && item.dataType === TASK_RESULT_DATA_TYPE ? [((value) => [value.taskId, value.ending] as const)(item.value as { taskId: string; ending: string })] : []))), [feed?.items]);
  const around: Shown = { artifact, older, onVersion, onChanges, onSaved, openTask, endings, lines: page.renderers?.data as Shown["lines"], retry: (turn) => void workforce.retryTurn(here!, turn).catch((error: unknown) => setProblem(errorText(error))) };
  const loading = here !== undefined && feed?.items === undefined && !feed?.error;
  return (
    <FlowProvider userId={page.userId} baseUrl={page.baseUrl} apiPath={page.apiPath} fetcher={page.fetcher} flowKind={flow ?? "agent"} sessionId={here} renderers={renderers}>
      <Around.Provider value={around}>
        <div
          ref={scroll.ref}
          className="af-lines"
          // Read by the keyboard too.
          tabIndex={0}
          role="log"
          aria-label="Conversation with Maker"
        >
          {feed?.hasEarlier ? (
            <Button look="quiet" onClick={() => void feed.loadEarlier()}>
              Show earlier messages
            </Button>
          ) : null}
          {loading ? <p className="af-quiet" role="status">Loading the conversation</p> : null}
          {here === undefined || (!loading && lines.length === 0 && !busy) ? <Empty artifact={artifact} /> : null}
          {lines.map((line) =>
            line.kind === "user" ? (
              <div key={line.id} className="af-mine" {...scroll.mine(line.id)}>
                <ItemsRenderer lines={[line]} />
              </div>
            ) : (
              <ItemsRenderer key={line.id} lines={[line]} toolGroupRenderer={Steps} />
            ),
          )}
          {busy && !writing ? <Working items={using} teammate={running.length === 0 && parked.length > 0} since={(running[0] ?? parked[0])?.startedAt} /> : null}
          {feed?.error ? <Problem onRetry={feed.retry}>This conversation couldn’t be read.</Problem> : null}
        </div>
        <form
          className="af-write"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          {scroll.atEnd ? null : (
            <Button className="af-latest" onClick={scroll.jump}>
              Jump to latest
            </Button>
          )}
          {(draft.failure ?? problem) === undefined ? null : <Problem>{draft.failure ?? problem}</Problem>}
          <div className="af-box">
            {older === undefined ? null : (
              <span className="af-chip" title="What you write is about this version. The change is saved as the newest.">
                <span>Version {older}</span>
              </span>
            )}
            <textarea
              ref={box}
              className="wsp-field"
              aria-label="Message to Maker"
              placeholder={hint}
              rows={1}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (!isSendKey(event, { enterSends: true })) return;
                event.preventDefault();
                send();
              }}
            />
            {busy && !draft.canSend ? (
              <Button aria-label="Stop" title="Stop Maker" disabled={running.length === 0 && parked.length === 0} onClick={stop}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />
                </svg>
              </Button>
            ) : (
              <Button type="submit" look="primary" aria-label="Send to Maker" title="Send to Maker" disabled={!draft.canSend || draft.sending}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />
                </svg>
              </Button>
            )}
          </div>
        </form>
      </Around.Provider>
    </FlowProvider>
  );
}

function Empty({ artifact }: { artifact?: Artifact }) {
  if (artifact === undefined) return null;
  const last = artifact.versions.at(-1)!;
  return (
    <div className="af-empty">
      <strong>Work on this with Maker</strong>
      <p>Ask for a change and it is saved as a new version. The older ones stay, and so does this conversation.</p>
      <p className="af-quiet">
        Now at version {last.n}, from {when(last.at)}.
      </p>
    </div>
  );
}
