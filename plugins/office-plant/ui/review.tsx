/** The day on one screen, the same on the page and in the sheet: what waits on you, what failed, what is under way, and what was finished. */
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Given, Unconfirmed, useAnswer, useDraft, useNames, usePlant } from "./api";
import { Plant } from "./plant";
import { Failed, Finished, UnderWay } from "./day";
import { ageOf, failedOf, type Look, lookOf, type Question, underWayOf, whyOf } from "./rules";
import { errorText, type Links } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import "./office-plant.css";

/** The keyboard was on something that is gone. */
const nowhere = () => document.activeElement === null || document.activeElement === document.body;

/** `onFirst` is told when the first question comes or the last goes, and once the first read is in. */
export function Review({ openTeammate, openTask, onFirst }: Links & { onFirst?: (review: HTMLElement) => void }) {
  const { look, questions, inbox, now, failed, refresh } = usePlant();
  const answer = useAnswer();
  const nameOf = useNames();
  const [trying, setTrying] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  // The questions answered from here, so the keyboard knows whose going it follows.
  const mine = useRef(new Set<string>());
  // A real question always takes the sample's place.
  const waits = questions.length > 0;
  useEffect(() => {
    if (waits) setTrying(false);
  }, [waits]);
  useEffect(() => {
    if (sheet.current !== null) onFirst?.(sheet.current);
  }, [waits, look === undefined, onFirst]);
  // The sample takes its buttons with it. The keyboard goes on from the heading.
  const tried = useRef(false);
  useEffect(() => {
    if (tried.current && !trying && nowhere()) sheet.current?.querySelector<HTMLElement>("[data-op-title]")?.focus();
    tried.current = trying;
  }, [trying]);

  const lost = failedOf(inbox, now);
  const working = underWayOf(inbox);
  const rows = { nameOf, now, openTask };
  return (
    <div className="op-root op-review" ref={sheet}>
      {failed ? <Problem onRetry={refresh}>{look === undefined ? "The plant didn’t load. Teammates isn’t answering." : "This may be out of date. Teammates isn’t answering."}</Problem> : null}
      {look === undefined ? (
        failed ? null : <Loading label="Loading the plant" />
      ) : trying && !waits ? (
        <Sample onEnd={() => setTrying(false)} />
      ) : (
        <>
          <Scene look={look} now={now}>
            {waits || look.finished > 0 ? null : (
              <Button look="primary" onClick={() => setTrying(true)}>
                Try it with three questions
              </Button>
            )}
          </Scene>
          <div className="op-columns">
            <div>
              <Waiting ids={questions.map((one) => one.id)} mine={mine.current}>
                {questions.map((one) => (
                  <Card key={one.id} question={one} now={now} from={nameOf(one.from)} holder={nameOf(one.holder)} onSend={(given) => (mine.current.add(one.id), answer(one, given))} onUnsure={refresh} openTeammate={openTeammate} />
                ))}
              </Waiting>
              <Failed tasks={lost} {...rows} />
            </div>
            <div>
              <UnderWay tasks={working} {...rows} />
              {look.finished === 0 ? null : <Finished inbox={inbox} failed={lost} working={working} questions={questions} {...rows} />}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** The plant on its sill, and beside it why it looks that way. */
function Scene({ look, now, title: own, note, children }: { look: Look; now: number; title?: string; note?: ReactNode; children?: ReactNode }) {
  const { title: usual, reason } = whyOf(look, now);
  const title = own ?? usual;
  return (
    <section className="op-scene" aria-label="The plant">
      <div className="op-sill">
        <Plant look={look} width={72} />
      </div>
      <div className="op-words">
        {note}
        <h2 tabIndex={-1} data-op-title>
          {title}
        </h2>
        <p>{reason}</p>
        {children}
      </div>
      <Announce>{title}</Announce>
    </section>
  );
}

/**
 * The list of questions. When one goes, the keyboard goes on to the next, or back to the heading. Only
 * your own answer moves it into a field: what you were writing must never land in another question,
 * and a second press must never say Yes to one.
 */
function Waiting({ ids, mine, children }: { ids: readonly string[]; mine?: ReadonlySet<string>; children: readonly ReactNode[] }) {
  const list = useRef<HTMLUListElement>(null);
  const had = useRef(ids);
  const inside = useRef(false);
  useEffect(() => {
    const gone = had.current.filter((id) => !ids.includes(id));
    had.current = ids;
    if (gone.length > 0 && inside.current && nowhere()) {
      const next = list.current?.querySelector<HTMLElement>(".op-card");
      const field = gone.every((id) => mine?.has(id)) ? next?.querySelector<HTMLElement>("textarea") : undefined;
      (field ?? next ?? document.querySelector<HTMLElement>("[data-op-title]"))?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ids`, by value.
  }, [ids.join()]);
  if (children.length === 0) return null;
  return (
    <ul ref={list} className="op-waiting" aria-label="Waiting on you" onFocus={() => (inside.current = true)} onBlur={(event) => (inside.current = event.relatedTarget === null || event.currentTarget.contains(event.relatedTarget))}>
      {children}
    </ul>
  );
}

type CardProps = { question: Question; now: number; from: string | null; holder: string | null; onSend: (given: Given) => Promise<void>; onUnsure: () => void } & Links;

function Card({ question, now, from, holder, onSend, onUnsure, openTeammate }: CardProps) {
  const [text, setText] = useDraft(question.id);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const send = async (given: Given) => {
    if (sending || ("text" in given && given.text === "")) return;
    setSending(true);
    setProblem(undefined);
    try {
      await onSend(given);
      setText("");
    } catch (error) {
      if (error instanceof Unconfirmed) {
        setProblem("Teammates didn’t confirm your answer. If the question stays here, send it again.");
        onUnsure();
      } else setProblem(`That answer didn’t go through. ${errorText(error)}`);
      setSending(false);
    }
  };
  const words = () => void send({ text: text.trim() });
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;
    words();
  };
  const { how, no } = question;
  return (
    <li className="op-card" tabIndex={-1}>
      <p className="op-from">
        {from ?? "A teammate"}
        {question.task === null ? null : <span>{question.task}</span>}
        <span className="op-age">{ageOf(question.since, now) ?? "Just now"}</span>
      </p>
      <p className="op-prompt">{question.prompt}</p>
      {question.behind === 0 ? null : <p className="op-behind">{question.behind === 1 ? "1 more task waits behind this." : `${question.behind} more tasks wait behind this.`}</p>}
      {how === "words" ? (
        <div className="op-reply">
          {/* Not disabled while it is sent: a disabled field drops the keyboard. */}
          <textarea className="op-field" rows={1} aria-label={`Your answer to: ${question.prompt}`} placeholder="Your answer" value={text} readOnly={sending} onChange={(event) => setText(event.target.value)} onKeyDown={onKey} />
          <Button look={text.trim() === "" ? undefined : "primary"} aria-disabled={sending || text.trim() === ""} onClick={words}>
            {sending ? "Sending" : "Send"}
          </Button>
        </div>
      ) : how === "yesno" ? (
        <div className="op-reply">
          <Button aria-disabled={sending} onClick={() => void send({ yes: true })}>
            Yes
          </Button>
          <Button aria-disabled={sending} onClick={() => void send({ yes: false })}>
            {no === "ends" ? "No, cancel the task" : "No"}
          </Button>
          {no === "may end" ? <span className="op-hint">A No may cancel the task.</span> : null}
        </div>
      ) : (
        <div className="op-reply">
          <span className="op-hint">This one needs more than words. Answer it in {holder === null ? "its conversation" : `your conversation with ${holder}`}.</span>
          {openTeammate === undefined || question.holder === null ? null : <Button onClick={() => openTeammate(question.holder!)}>Open conversation</Button>}
        </div>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </li>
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
  const cards = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (landed && nowhere()) cards.current?.querySelector<HTMLElement>("button")?.focus();
  }, [landed]);
  const waiting = landed ? left : [];
  const over = left.length === 0;
  return (
    <>
      <Scene
        look={lookOf(waiting.map(() => ({ since: began })), 12, 1)}
        now={began}
        title={over ? "You’re all caught up" : undefined}
        note={
          <p className="op-sample">
            <strong>Sample.</strong> None of this is real.
          </p>
        }
      >
        <Button look={over ? "primary" : "quiet"} onClick={onEnd}>
          End the sample
        </Button>
      </Scene>
      <div ref={cards}>
        <Waiting ids={waiting}>
          {TRIAL.filter((one) => waiting.includes(one.id)).map((one) => (
            <li key={one.id} className="op-card" tabIndex={-1}>
              <p className="op-from">{one.from}</p>
              <p className="op-prompt">{one.prompt}</p>
              <div className="op-reply">
                <Button onClick={() => setLeft((now) => now.filter((id) => id !== one.id))}>{one.say}</Button>
              </div>
            </li>
          ))}
        </Waiting>
      </div>
    </>
  );
}
