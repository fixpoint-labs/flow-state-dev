/** The plant up close (`teammates.sheets`): why it looks as it does, and the questions that weigh on it. */
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Given, useAnswer, useNames, usePlant } from "./api";
import { Plant } from "./plant";
import { type Look, lookOf, type Question, whyOf } from "./rules";
import { errorText, type Links, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import "./office-plant.css";

export default function PlantSheet({ openTeammate }: Links) {
  // Taken answers, so a leaf opens as soon as Teammates has one, not on its next read.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const { look, questions, now, failed, refresh } = usePlant(answered);
  const answer = useAnswer();
  const nameOf = useNames();
  const [trying, setTrying] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const toTop = useStartAtTop();
  // A real question always takes the sample's place.
  const waits = questions.length > 0;
  useEffect(() => {
    if (waits) setTrying(false);
  }, [waits]);
  // The sheet follows its end when it grows. New questions come in under the plant, not over it, unless you are writing.
  const ids = questions.map((one) => one.id).join();
  useEffect(() => {
    if (!sheet.current?.contains(document.activeElement)) toTop(sheet.current);
  }, [ids, look === undefined, toTop]);
  const send = useCallback(
    async (question: Question, given: Given) => {
      await answer(question, given);
      setAnswered((now) => new Set(now).add(question.id));
    },
    [answer],
  );

  return (
    <div className="op-root op-sheet" ref={sheet}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{look === undefined ? "The plant didn’t load. Teammates isn’t answering." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {look === undefined ? (
        failed === undefined ? <Loading label="Loading the plant" /> : null
      ) : trying && !waits ? (
        <Sample onEnd={() => setTrying(false)} />
      ) : (
        <>
          <Scene look={look} now={now}>
            {waits ? null : (
              <Button look={look.finished === 0 ? "primary" : undefined} onClick={() => setTrying(true)}>
                Try it with three questions
              </Button>
            )}
          </Scene>
          <Waiting>
            {questions.map((one, i) => (
              <Card key={one.id} question={one} from={nameOf(one.from)} first={i === 0} onSend={(given) => send(one, given)} openTeammate={openTeammate} />
            ))}
          </Waiting>
          <Legend look={look} />
        </>
      )}
    </div>
  );
}

/** The plant on its sill, and beside it why it looks that way. */
function Scene({ look, now, note, children }: { look: Look; now: number; note?: ReactNode; children?: ReactNode }) {
  const { title, reason } = whyOf(look, now);
  return (
    <section className="op-scene" aria-label="The plant">
      <div className="op-sill">
        <Plant look={look} width={168} />
      </div>
      <div className="op-words">
        {note}
        <h2 tabIndex={-1} data-op-title>
          {title}
        </h2>
        <p>{reason}</p>
        {children}
      </div>
      <Announce>{`${title}. ${reason}`}</Announce>
    </section>
  );
}

/** The list of questions. When one goes, the keyboard goes on to the next, or back to the heading. */
function Waiting({ children }: { children: readonly ReactNode[] }) {
  const list = useRef<HTMLUListElement>(null);
  const had = useRef(children.length);
  const inside = useRef(false);
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (children.length < had.current && inside.current && lost) {
      const next = list.current?.querySelector<HTMLElement>("textarea, button") ?? document.querySelector<HTMLElement>("[data-op-title]");
      next?.focus({ preventScroll: true });
    }
    had.current = children.length;
  }, [children.length]);
  if (children.length === 0) return null;
  return (
    <ul ref={list} className="op-waiting" aria-label="Waiting on you" onFocus={() => (inside.current = true)} onBlur={(event) => (inside.current = event.relatedTarget === null || event.currentTarget.contains(event.relatedTarget))}>
      {children}
    </ul>
  );
}

const draftKey = (id: string) => `office-plant.draft.${id}`;

function Card({ question, from, first, onSend, openTeammate }: { question: Question; from: string | null; first: boolean; onSend: (given: Given) => Promise<void> } & Links) {
  const [text, setText] = useState(() => localStorage.getItem(draftKey(question.id)) ?? "");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const write = (next: string) => {
    setText(next);
    // A reload closes the sheet, so half an answer is kept.
    if (next === "") localStorage.removeItem(draftKey(question.id));
    else localStorage.setItem(draftKey(question.id), next);
  };
  const send = async (given: Given) => {
    if (sending || ("text" in given && given.text === "")) return;
    setSending(true);
    setProblem(undefined);
    try {
      await onSend(given);
      localStorage.removeItem(draftKey(question.id));
    } catch (error) {
      if (!here.current) return;
      setProblem(errorText(error));
      setSending(false);
    }
  };
  const words = () => void send({ text: text.trim() });
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    words();
  };
  const { how, no } = question;
  return (
    <li className="op-card">
      <p className="op-from">
        {from ?? "A teammate"}
        {question.task === null ? null : <span>{question.task}</span>}
      </p>
      <p className="op-prompt">{question.prompt}</p>
      {how === "words" ? (
        <div className="op-reply">
          {/* Not disabled while it is sent: a disabled field drops the keyboard. */}
          <textarea className="op-field" rows={1} aria-label={`Your answer to: ${question.prompt}`} placeholder="Your answer" value={text} readOnly={sending} onChange={(event) => write(event.target.value)} onKeyDown={onKey} />
          <Button look={first ? "primary" : undefined} aria-disabled={sending || text.trim() === ""} onClick={words}>
            {sending ? "Sending" : "Send"}
          </Button>
        </div>
      ) : how === "yesno" ? (
        <div className="op-reply">
          <Button look={first ? "primary" : undefined} aria-disabled={sending} onClick={() => void send({ yes: true })}>
            Yes
          </Button>
          <Button aria-disabled={sending} onClick={() => void send({ yes: false })}>
            {no === "ends" ? "No, cancel the task" : "No"}
          </Button>
          {no === "may end" ? <span className="op-hint">A No may cancel the task.</span> : null}
        </div>
      ) : (
        <div className="op-reply">
          <span className="op-hint">This one needs more than words. Answer it in {from === null ? "its conversation" : `your conversation with ${from}`}.</span>
          {openTeammate === undefined || question.from === null ? null : <Button onClick={() => openTeammate(question.from!)}>Open conversation</Button>}
        </div>
      )}
      {problem === undefined ? null : <Problem>That answer didn’t go through. {problem}</Problem>}
    </li>
  );
}

/** What each part stands for, with today's numbers. */
function Legend({ look }: { look: Look }) {
  return (
    <dl className="op-key">
      <div>
        <dt>Leaves</dt>
        <dd>
          {look.leaves} now, from {look.finished === 0 ? "no finished tasks yet" : look.finished === 1 ? "1 finished task" : `${look.finished} finished tasks`}. Only the conversations you still have count.
        </dd>
      </div>
      <div>
        <dt>Flowers</dt>
        <dd>One for each task finished today, up to five.</dd>
      </div>
      <div>
        <dt>Drooping</dt>
        <dd>Each question that waits on you curls a leaf. Answer it, here or in its conversation, and the leaf opens.</dd>
      </div>
    </dl>
  );
}

const TRIAL = [
  { id: "s1", from: "Writer", prompt: "Which headline goes on the launch page?", say: "The short one" },
  { id: "s2", from: "Researcher", prompt: "Can I leave out last year’s numbers?", say: "Yes, leave them out" },
  { id: "s3", from: "Chief of Staff", prompt: "Who should see the draft first?", say: "Send it to me" },
] as const;

/** Three made-up questions on a made-up plant. It lives in this page only. */
function Sample({ onEnd }: { onEnd: () => void }) {
  const [began] = useState(Date.now);
  // It opens upright and droops as the questions land, so both are seen.
  const [landed, setLanded] = useState(false);
  const [left, setLeft] = useState<readonly string[]>(TRIAL.map((one) => one.id));
  useEffect(() => {
    const timer = setTimeout(() => setLanded(true), 350);
    return () => clearTimeout(timer);
  }, []);
  const waiting = landed ? left : [];
  return (
    <>
      <Scene
        look={lookOf(waiting.map(() => ({ since: began })), 12, 1)}
        now={began}
        note={
          <p className="op-sample">
            <strong>Sample.</strong> None of this is real.
          </p>
        }
      >
        <Button autoFocus look={left.length === 0 ? "primary" : undefined} onClick={onEnd}>
          End the sample
        </Button>
      </Scene>
      <Waiting>
        {TRIAL.filter((one) => waiting.includes(one.id)).map((one, i) => (
          <li key={one.id} className="op-card">
            <p className="op-from">{one.from}</p>
            <p className="op-prompt">{one.prompt}</p>
            <div className="op-reply">
              <Button look={i === 0 ? "primary" : undefined} onClick={() => setLeft((now) => now.filter((id) => id !== one.id))}>
                {one.say}
              </Button>
            </div>
          </li>
        ))}
      </Waiting>
    </>
  );
}
