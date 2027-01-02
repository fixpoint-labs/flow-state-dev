/** How things stood at the handle: what was open, the work, and what had been decided. */
import type { ReactNode } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useHeld } from "./held";
import { Entry, Few, type Names, type Openers, Part, TaskTitle } from "./list";
import { type Failure, type Moment, short } from "./rules";
import { answerAfter, capital, contextOf, fateAfter, later, quoteOf, stateWords, stopOf } from "./words";

export function Day({
  moment,
  at,
  past,
  moving,
  led,
  traced,
  nameOf,
  titleOf,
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
  titleOf: (id: string) => string | undefined;
  onFollow: (failure: Failure) => void;
  onGo: (at: number) => void;
} & Openers) {
  return (
    <div className="tm-day" ref={useHeld<HTMLDivElement>(moving)}>
      <Part title="Open questions" count={moment.open.length} none="None.">
        <Few of={moment.open}>
          {(one) => (
            <Entry key={one.key} at={one.at} main={short(one.prompt)} side={`${nameOf(one.who) ?? "A teammate"} asked`}>
              {past ? <Later>{answerAfter(one, at, nameOf) ?? "Still open today"}</Later> : null}
            </Entry>
          )}
        </Few>
      </Part>
      <Part title="Work" count={moment.work.length} none="Nothing under way.">
        <Few of={moment.work} few={6}>
          {(one) => {
            const fate = past ? fateAfter(one.task, at) : undefined;
            const name = nameOf(one.task.who);
            return (
              <Entry
                key={one.task.key}
                at={one.since}
                tone={one.failure === undefined ? undefined : "failed"}
                main={<TaskTitle task={one.task} openTask={openTask} />}
                side={
                  <>
                    <span className="tm-state" data-state={one.onYou ? "you" : one.state}>
                      {stateWords(one, one.task, at)}
                    </span>
                    {name === undefined ? null : ` · ${name}`}
                  </>
                }
              >
                {one.failure === undefined ? null : (
                  <>
                    {one.failure.why === undefined ? null : <p className="tm-why">{one.failure.why}</p>}
                    <Button className="tm-small" onClick={() => onFollow(one.failure!)}>
                      Follow it back
                    </Button>
                  </>
                )}
                {one.state !== "stopped" ? null : <Side>{stopOf(one.task, one.since, nameOf, titleOf)}</Side>}
                {fate === undefined ? null : <Later>{fate}</Later>}
              </Entry>
            );
          }}
        </Few>
        {moment.before === 0 ? null : <p className="tm-quiet">{moment.before === 1 ? "1 task ended earlier." : `${moment.before} tasks ended earlier.`}</p>}
      </Part>
      <Part title="Decided" count={moment.decided.length} none="Nothing on record yet.">
        <Few of={moment.decided}>
          {(one) => (
            <Entry key={one.key} at={one.at} tone={one.key === traced ? "traced" : undefined} main={quoteOf(one)} side={contextOf(one, nameOf)}>
              {(one.key === traced ? [] : (led.get(one.key) ?? [])).map((failure) => (
                <Later key={failure.key}>
                  <button type="button" onClick={() => onGo(failure.at)}>
                    {capital(later(one.at, failure.at))}, failed: {failure.title}
                  </button>
                </Later>
              ))}
            </Entry>
          )}
        </Few>
      </Part>
    </div>
  );
}

const Side = ({ children }: { children: string | undefined }) => (children === undefined ? null : <p className="tm-side">{children}</p>);

/** Something known only from here, not then. */
function Later({ children }: { children: ReactNode }) {
  return <p className="tm-later">{children}</p>;
}
