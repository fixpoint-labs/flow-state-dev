/** How things stood at the handle: what was decided, what was open, and the work. */
import { type ReactNode, useState } from "react";
import { type Openers, useHeld } from "./shared/page";
import { Button } from "./shared/parts";
import { type Failure, type Moment, type Said, short, type Work } from "./rules";
import { answerAfter, capital, contextOf, fateOf, later, quoteOf, when, stateWords } from "./words";

type Names = (id: string | undefined) => string | undefined;
const FEW = 4;

export function Day({
  moment,
  at,
  past,
  moving,
  led,
  traced,
  nameOf,
  onFollow,
  onGo,
  openTask,
}: {
  moment: Moment;
  at: number;
  /** The handle is in the past, so what came later can be told. */
  past: boolean;
  /** The handle is on the move, so nothing may jump. */
  moving: boolean;
  led: ReadonlyMap<string, readonly Failure[]>;
  /** What the card above already tells in full. */
  traced: string | undefined;
  nameOf: Names;
  onFollow: (failure: Failure) => void;
  onGo: (at: number) => void;
} & Openers) {
  return (
    <div className="tm-day" ref={useHeld<HTMLDivElement>(moving)}>
      <div className="tm-column">
        <Part title="Open questions" count={moment.open.length} none="None.">
          <Few of={moment.open}>
            {(one) => (
              <li key={one.key} className="tm-card" data-kind="question">
                <p className="tm-card-main">{short(one.prompt)}</p>
                <p className="tm-card-side">
                  {nameOf(one.who) === undefined ? "Asked" : `${nameOf(one.who)} asked`} {when(one.at)}
                </p>
                {past ? <Later>{answerAfter(one, at) ?? "Still open today"}</Later> : null}
              </li>
            )}
          </Few>
        </Part>
        <Part title="Decided" count={moment.decided.length} none="Nothing on record yet.">
          <Few of={moment.decided}>{(one) => <Decision key={one.key} said={one} name={nameOf(one.who)} at={at} traced={one.key === traced} failures={led.get(one.key) ?? []} onGo={onGo} />}</Few>
        </Part>
      </div>
      <Part title="Work" count={moment.work.length} none="Nothing under way.">
        <Few of={moment.work} few={6}>
          {(one) => <WorkCard key={one.task.key} work={one} name={nameOf(one.task.who)} at={at} past={past} onFollow={onFollow} openTask={openTask} />}
        </Few>
        {moment.before === 0 ? null : <p className="tm-quiet">{moment.before === 1 ? "1 task ended earlier." : `${moment.before} tasks ended earlier.`}</p>}
      </Part>
    </div>
  );
}

function Part({ title, count, none, children }: { title: string; count: number; none: string; children: ReactNode }) {
  return (
    <section className="tm-part" aria-label={title}>
      <h3>
        {title} <span className="tm-count">{count}</span>
      </h3>
      {count === 0 ? <p className="tm-quiet">{none}</p> : null}
      {children}
    </section>
  );
}

/** The first few, and a way to the rest. */
function Few<T>({ of, few = FEW, children }: { of: readonly T[]; few?: number; children: (one: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (of.length === 0) return null;
  return (
    <>
      <ul className="tm-cards">{(all ? of : of.slice(0, few)).map(children)}</ul>
      {of.length <= few ? null : (
        <Button look="quiet" className="tm-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${of.length - few} more`}
        </Button>
      )}
    </>
  );
}

/** Something known only from here, not then. */
function Later({ children }: { children: ReactNode }) {
  return <p className="tm-later">{children}</p>;
}

function Decision({ said, name, at, traced, failures, onGo }: { said: Said; name: string | undefined; at: number; traced: boolean; failures: readonly Failure[]; onGo: (at: number) => void }) {
  return (
    <li className="tm-card" data-kind="decision" data-traced={traced || undefined}>
      <p className="tm-card-main">{quoteOf(said)}</p>
      <p className="tm-card-side">
        {traced ? null : contextOf(said, name)} <span className="tm-when">{when(said.at)}</span>
      </p>
      {(traced ? [] : failures).map((failure) => (
        <p key={failure.key} className="tm-after" data-later={failure.at > at || undefined}>
          <button type="button" onClick={() => onGo(failure.at)}>
            {capital(later(said.at, failure.at))}, failed: {failure.title}
          </button>
        </p>
      ))}
    </li>
  );
}

function WorkCard({ work, name, at, past, onFollow, openTask }: { work: Work; name: string | undefined; at: number; past: boolean; onFollow: (failure: Failure) => void } & Openers) {
  const { task, state, failure, onYou } = work;
  const fate = past ? fateOf(task, at) : undefined;
  return (
    <li className="tm-card" data-kind="work" data-state={onYou ? "you" : state}>
      <p className="tm-card-main">
        {openTask === undefined ? (
          task.title
        ) : (
          <button type="button" className="tm-link" onClick={() => openTask({ sessionId: task.sessionId, taskId: task.id })}>
            {task.title}
          </button>
        )}
      </p>
      <p className="tm-card-side">
        <span className="tm-state">{stateWords(work, task, at)}</span>
        {name === undefined ? null : ` · ${name}`}
      </p>
      {failure === undefined ? null : (
        <>
          {failure.why === undefined ? null : <p className="tm-why">{failure.why}</p>}
          <Button className="tm-small" onClick={() => onFollow(failure)}>
            Follow it back
          </Button>
        </>
      )}
      {fate === undefined ? null : <Later>{fate}</Later>}
    </li>
  );
}
