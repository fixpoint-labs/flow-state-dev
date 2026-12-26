/** What happened between the handle and now, and a copy of it as an update to paste. What is open now is only counted here: "How it stood" lists it, and so does the copy. */
import { useEffect, useRef, useState } from "react";
import type { Openers } from "./shared/page";
import { Button } from "./shared/parts";
import type { Link } from "../kit/links";
import { Entry, Few, type Names, Part, TaskTitle } from "./list";
import { causesOf, type Failure, type History, type Lead, sameDay, type Since } from "./rules";
import { before, contextOf, isNothing, quoteOf, span, stateWords, stopOf, summaryOf, updateOf } from "./words";

export function Changed({
  history,
  links,
  since,
  from,
  now,
  sample,
  gaps,
  nameOf,
  titleOf,
  onFollow,
  onNow,
  onDay,
  openTask,
}: {
  history: History;
  links: readonly Link[];
  since: Since;
  from: number;
  now: number;
  sample: boolean;
  /** What the history lacks, for the copy to say too. */
  gaps: string | undefined;
  nameOf: Names;
  titleOf: (id: string) => string | undefined;
  /** Go back to what was said before a failure: to the first of it, or to the one picked. */
  onFollow: (failure: Failure, said?: string) => void;
  /** Show how things stand now. */
  onNow: () => void;
  onDay: (at: number) => void;
} & Openers) {
  if (isNothing(since)) return <p className="tm-nothing">Nothing changed since then, and nothing is open.</p>;
  const quiet = [since.failed, since.decided, since.told, since.finished, since.stopped].every((part) => part.length === 0);
  const by = (id: string | undefined, words = "") => [nameOf(id), words].filter(Boolean).join(" · ");
  return (
    <div className="tm-changed">
      <div className="tm-summary">
        <p>{summaryOf(since, now)}</p>
        {since.open.length + since.work.length === 0 ? null : (
          <Button look="quiet" onClick={onNow}>
            See what is open now
          </Button>
        )}
        <Copy text={() => updateOf({ since, from, now, nameOf, titleOf, sample, gaps })} />
      </div>
      {quiet ? <p className="tm-quiet">Nothing was decided, finished, stopped or failed since then.</p> : null}
      <div className="tm-column">
        {since.failed.length === 0 ? null : (
          <Part title="Failed" count={since.failed.length}>
            <Few of={since.failed}>
              {({ failure, task, state }) => {
                const causes = causesOf(history, links, failure);
                return (
                  <Entry key={failure.key} at={failure.at} tone="failed" onDay={onDay} main={<TaskTitle task={task} openTask={openTask} />} side={by(task.who, state === "failed" ? "" : `now: ${stateWords({ state, onYou: false }, task, now).toLowerCase()}`)}>
                    {failure.why === undefined ? null : <p className="tm-why">{failure.why}</p>}
                    {causes.length > 1 ? (
                      <Causes causes={causes} failure={failure} nameOf={nameOf} onFollow={onFollow} />
                    ) : (
                      <p className="tm-before">
                        {causes[0] === undefined ? null : (
                          <span>
                            {before(causes[0], failure.at, nameOf)}: {quoteOf(causes[0].said)}
                          </span>
                        )}
                        <Button onClick={() => onFollow(failure)}>{causes[0] === undefined ? "Find what led to it" : sameDay(causes[0].said.at, failure.at) ? "Go to that moment" : "Go to that day"}</Button>
                      </p>
                    )}
                  </Entry>
                );
              }}
            </Few>
          </Part>
        )}
        {since.decided.length === 0 ? null : (
          <Part title="Decided" count={since.decided.length}>
            <Few of={since.decided}>{(one) => <Entry key={one.key} at={one.at} onDay={onDay} main={quoteOf(one)} side={contextOf(one, nameOf)} />}</Few>
          </Part>
        )}
        {since.told.length === 0 ? null : (
          <Part title="Told to teammates" count={since.told.length}>
            <Few of={since.told} few={3}>
              {(one) => <Entry key={one.key} at={one.at} onDay={onDay} main={quoteOf(one)} side={[nameOf(one.who), titleOf(one.task ?? "")].filter(Boolean).join(" · ")} />}
            </Few>
          </Part>
        )}
      </div>
      <div className="tm-column">
        {since.finished.length === 0 ? null : (
          <Part title="Finished" count={since.finished.length}>
            <Few of={since.finished}>{({ task, at }) => <Entry key={task.key} at={at} onDay={onDay} main={<TaskTitle task={task} openTask={openTask} />} side={by(task.who, `${span(at - task.steps[0]!.at)} after it was filed`)} />}</Few>
          </Part>
        )}
        {since.stopped.length === 0 ? null : (
          <Part title="Stopped" count={since.stopped.length}>
            <Few of={since.stopped}>{({ task, at }) => <Entry key={task.key} at={at} onDay={onDay} main={<TaskTitle task={task} openTask={openTask} />} side={stopOf(task, at, nameOf, titleOf) ?? by(task.who)} />}</Few>
          </Part>
        )}
      </div>
    </div>
  );
}

/** Several things said in the task before it failed. The record can't tell which mattered, so each is shown and none is picked. */
function Causes({ causes, failure, nameOf, onFollow }: { causes: readonly Lead[]; failure: Failure; nameOf: Names; onFollow: (failure: Failure, said: string) => void }) {
  return (
    <div className="tm-causes">
      <p>Said {causes[0]!.tie === "above" ? "in the task it was part of" : "in this task"} before it failed:</p>
      <Few of={causes} few={8}>
        {(lead) => (
          <li key={lead.said.key}>
            <button type="button" title="See how it stood then" onClick={() => onFollow(failure, lead.said.key)}>
              <span>{quoteOf(lead.said)}</span>
              <small>
                {contextOf(lead.said, nameOf)} · {span(failure.at - lead.said.at)} before
              </small>
            </button>
          </li>
        )}
      </Few>
    </div>
  );
}

/** Copies the update, or shows it to copy by hand where the browser doesn't let a page write to the clipboard. */
function Copy({ text }: { text: () => string }) {
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState<string>();
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_500);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => area.current?.select(), [byHand]);
  const copy = async () => {
    const words = text();
    try {
      await navigator.clipboard.writeText(words);
      setByHand(undefined);
      setCopied(true);
    } catch {
      setByHand(words);
    }
  };
  return (
    <>
      <Button look="primary" onClick={() => void copy()}>
        <span aria-live="polite">{copied ? "Copied" : "Copy as an update"}</span>
      </Button>
      {byHand === undefined ? null : (
        <label className="tm-by-hand">
          The browser didn’t allow copying. Copy it from here:
          <textarea ref={area} readOnly rows={8} value={byHand} />
        </label>
      )}
    </>
  );
}
