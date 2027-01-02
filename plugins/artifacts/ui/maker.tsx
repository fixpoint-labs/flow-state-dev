/** Asking Maker for something new, and everything it has going. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { codingIn, useAct, useCoding, useHidden, useNames, useRecentTalks, useTurns, useWaitsForUser, useWork, type Work } from "./api";
import { exactly, when } from "./bits";
import { inTalk, type Listed, type Making } from "./rules";

/** The most one request holds, in characters. */
const MOST = 20_000;

export interface MakerFormProps {
  readonly label: string;
  readonly hint: string;
  readonly button: string;
  /** The words so far, kept by whoever draws this, so they outlive it. */
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onSend: (text: string) => Promise<void>;
  readonly busy?: boolean;
  /** There is something to send without any words. */
  readonly ready?: boolean;
  readonly autoFocus?: boolean;
  /** Each new number puts the keyboard at the end of the words. */
  readonly start?: number;
  /** What the words are for, in the box before them. */
  readonly chip?: ReactNode;
  /** The button stands under the box with its name on it. */
  readonly named?: boolean;
}

export function MakerForm({ label, hint, button, text, onText, onSend, busy = false, ready: enough = false, autoFocus, start, chip, named = false }: MakerFormProps) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  // Words put in from elsewhere: go on writing after them.
  useEffect(() => {
    if (start === undefined || start === 0) return;
    box.current!.focus();
    box.current!.setSelectionRange(box.current!.value.length, box.current!.value.length);
  }, [start]);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const over = text.trim().length - MOST;
  const ready = over <= 0 && (enough || text.trim() !== "") && !busy && !sending;
  const send = async () => {
    if (!ready) return;
    setSending(true);
    setProblem(undefined);
    try {
      await onSend(text.trim());
      onText("");
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="af-maker"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="af-box">
        {chip}
        <textarea
          ref={box}
          id={id}
          className="wsp-field"
          rows={1}
          value={text}
          placeholder={hint}
          autoFocus={autoFocus}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void send();
          }}
        />
        {named ? null : (
          <Button type="submit" look="primary" disabled={!ready} aria-label={button} title={button}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />
            </svg>
          </Button>
        )}
      </div>
      {named ? (
        <Button type="submit" look="primary" disabled={!ready}>
          {button}
        </Button>
      ) : null}
      {over > 0 ? <Problem>{`That is ${over.toLocaleString()} ${over === 1 ? "character" : "characters"} too long. Maker takes up to ${MOST.toLocaleString()} at a time.`}</Problem> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

/** One thing Maker has going, or that failed. */
interface Line {
  readonly key: string;
  readonly title: string;
  readonly state: "queued" | "working" | "waiting" | "failed";
  readonly said: string;
  readonly at: number;
  readonly open: () => void;
  readonly drop?: () => void;
  /** Whether how it stands was read since the screen opened: until then nothing is dropped over it. */
  readonly answered: boolean;
}
/** What a line says under its title. */
const says = ({ state, said }: Line) => (state === "failed" ? `Failed. ${said}` : state === "waiting" ? said : state === "queued" ? "Waiting to start" : said || "Working");

function WorkLine({ line }: { line: Line }) {
  return (
    <li data-state={line.state}>
      <button type="button" onClick={line.open}>
        <i aria-hidden />
        <span className="af-title">
          <span title={line.title}>{line.title}</span>
          <span className="af-quiet" title={line.said || undefined}>
            {says(line)}
          </span>
        </span>
        <time className="af-quiet" dateTime={new Date(line.at).toISOString()} title={exactly(line.at)}>
          {when(line.at)}
        </time>
      </button>
      {line.drop === undefined ? null : (
        <Button look="quiet" aria-label={`Dismiss ${line.title}`} disabled={!line.answered} onClick={line.drop}>
          Dismiss
        </Button>
      )}
    </li>
  );
}

/** A conversation with Maker, while it goes on, waits for the user, or ended in a failure nobody put away. With `onDrop`, nothing is made in it yet, so it stays until something is. */
function TalkLine({ session, title, at, hidden, coding, answered, onOpen, onHide, onDrop }: { session: string; title: string; at?: number; coding: Work | undefined; answered: boolean; hidden: ReadonlySet<string>; onOpen: () => void; onHide: (turn: string) => void; onDrop?: () => void }) {
  const turns = useTurns(session);
  // One that still goes on, before a newer one that ended.
  const last = turns?.findLast((turn) => turn.status === "in_progress") ?? turns?.findLast((turn) => turn.status === "suspended") ?? turns?.at(-1);
  const names = useNames();
  const asks = useWaitsForUser(session, last?.status === "suspended");
  if (last === undefined)
    return turns === undefined || onDrop === undefined ? null : <WorkLine line={{ key: session, title, at: at!, open: onOpen, answered, state: "waiting", said: "Your words didn’t reach Maker", drop: onDrop }} />;
  const line = { key: session, title, at: at ?? last.startedAt, open: onOpen, answered };
  if (last.status === "in_progress") return <WorkLine line={{ ...line, state: "working", said: "" }} />;
  if (last.status === "suspended") return <WorkLine line={{ ...line, ...(asks ? { state: "waiting", said: "Needs your answer" } : { state: "working", said: asks === undefined ? "Waiting" : "Waiting for a teammate’s answer" }) }} />;
  // Maker's own turn is over while the coding agent it gave the work to goes on.
  if (coding !== undefined) return <WorkLine line={{ ...line, state: coding.state, said: coding.state === "waiting" ? `${names(coding.assignee)} has a question for you` : `${names(coding.assignee)} is making it` }} />;
  if (last.status === "failed" && !hidden.has(last.id)) return <WorkLine line={{ ...line, state: "failed", said: last.error?.message ?? "It doesn’t say why.", drop: onDrop ?? (() => onHide(last.id)) }} />;
  return onDrop === undefined ? null : <WorkLine line={{ ...line, state: "waiting", said: last.status === "aborted" ? "You stopped it before anything was made" : "Maker answered, and nothing is made yet", drop: onDrop }} />;
}

/** Everything Maker has going, and what failed lately: the conversations here, which open on this page, and the tasks teammates gave it, which open as every task in Workstation does. */
export function Tasks({ artifacts, making, openTask, onOpen, onChanged }: { artifacts: readonly Listed[]; making: readonly Making[]; openTask: WorkstationLinks["openTask"]; onOpen: (item: string) => void; onChanged: () => void }) {
  const [hidden, hide] = useHidden();
  const act = useAct();
  const { work: all, answered } = useWork();
  const work = all.filter((one) => !hidden.has(one.taskId));
  const talks = useRecentTalks(artifacts, making);
  const { work: coding } = useCoding();
  const id = useId();
  return (
    <section aria-labelledby={id} className="af-doing">
      <h3 id={id}>Maker’s work</h3>
      <ul className="af-list af-tasks">
        {[...making].reverse().map((one) => (
          <TalkLine key={one.session} session={one.session} title={one.text} at={one.at} hidden={NONE} coding={codingIn(coding, one.session)} answered={answered} onOpen={() => onOpen(inTalk(one.session))} onHide={hide} onDrop={() => void act("dropTalk", { session: one.session }).then(onChanged, () => undefined)} />
        ))}
        {talks.map(({ session, title, artifact }) => (
          <TalkLine key={session} session={session} title={title} hidden={hidden} coding={codingIn(coding, session)} answered={answered} onOpen={() => onOpen(artifact?.id ?? inTalk(session))} onHide={hide} />
        ))}
        {work.map(({ taskId, sessionId, ...one }) => (
          <WorkLine key={sessionId + taskId} line={{ ...one, answered, key: taskId, said: one.state === "waiting" ? `Needs your answer. ${one.said}` : one.said, open: () => openTask({ sessionId, taskId }), ...(one.state === "failed" ? { drop: () => hide(taskId) } : {}) }} />
        ))}
      </ul>
    </section>
  );
}
const NONE: ReadonlySet<string> = new Set();
