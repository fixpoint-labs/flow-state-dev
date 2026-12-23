/** What happened between the handle and now, and a copy of it as an update to paste. */
import { useEffect, useRef, useState } from "react";
import type { Openers } from "./shared/page";
import { Button } from "./shared/parts";
import type { Link } from "../kit/links";
import { Entry, Few, type Names, Part, TaskTitle } from "./list";
import { type Failure, type History, leadsOf, short, type Since } from "./rules";
import { contextOf, isNothing, quoteOf, span, stateWords, summaryOf, updateOf } from "./words";

export function Changed({
  history,
  links,
  since,
  from,
  now,
  sample,
  nameOf,
  onFollow,
  onDay,
  openTask,
}: {
  history: History;
  links: readonly Link[];
  since: Since;
  from: number;
  now: number;
  sample: boolean;
  nameOf: Names;
  onFollow: (failure: Failure) => void;
  onDay: (at: number) => void;
} & Openers) {
  if (isNothing(since)) return <p className="tm-nothing">Nothing changed since then, and nothing is open.</p>;
  const by = (id: string | undefined, words = "") => [nameOf(id), words].filter(Boolean).join(" · ");
  return (
    <div className="tm-changed">
      <div className="tm-summary">
        <p>{summaryOf(since)}</p>
        <Copy text={() => updateOf(since, from, now, nameOf, sample)} />
      </div>
      <div className="tm-column">
        <Part title="Waiting on you" count={since.open.length} none="Nothing.">
          <Few of={since.open}>
            {(one) => {
              const task = history.tasks.find((other) => other.key === one.task);
              return (
                <Entry key={one.key} at={one.at} tone="you" onDay={onDay} main={short(one.prompt)} side={by(one.who, `asked ${span(now - one.at)} ago`)}>
                  {task === undefined ? null : (
                    <p className="tm-side">
                      For: <TaskTitle task={task} openTask={openTask} />
                    </p>
                  )}
                </Entry>
              );
            }}
          </Few>
        </Part>
        {since.failed.length === 0 ? null : (
          <Part title="Failed" count={since.failed.length}>
            <Few of={since.failed}>
              {({ failure, task, state }) => {
                const lead = leadsOf(history, links, failure)[0];
                return (
                  <Entry key={failure.key} at={failure.at} tone="failed" onDay={onDay} main={<TaskTitle task={task} openTask={openTask} />} side={by(task.who, state === "failed" ? "" : `now: ${stateWords({ state, onYou: false }, task, now).toLowerCase()}`)}>
                    {failure.why === undefined ? null : <p className="tm-why">{failure.why}</p>}
                    <p className="tm-before">
                      {lead === undefined ? null : (
                        <span>
                          {span(failure.at - lead.said.at)} before, you said: {quoteOf(lead.said)}
                        </span>
                      )}
                      <Button onClick={() => onFollow(failure)}>{lead === undefined ? "Find what led to it" : "Go to that day"}</Button>
                    </p>
                  </Entry>
                );
              }}
            </Few>
          </Part>
        )}
        {since.decided.length === 0 ? null : (
          <Part title="Decided" count={since.decided.length}>
            <Few of={since.decided}>{(one) => <Entry key={one.key} at={one.at} onDay={onDay} main={quoteOf(one)} side={contextOf(one, nameOf(one.who))} />}</Few>
          </Part>
        )}
      </div>
      <div className="tm-column">
        {since.finished.length === 0 ? null : (
          <Part title="Finished" count={since.finished.length}>
            <Few of={since.finished}>{({ task, at }) => <Entry key={task.key} at={at} onDay={onDay} main={<TaskTitle task={task} openTask={openTask} />} side={by(task.who, `took ${span(at - task.steps[0]!.at)}`)} />}</Few>
          </Part>
        )}
        {since.work.length === 0 ? null : (
          <Part title="Under way" count={since.work.length}>
            <Few of={since.work}>
              {(one) => <Entry key={one.task.key} at={one.task.steps[0]!.at} onDay={onDay} main={<TaskTitle task={one.task} openTask={openTask} />} side={by(one.task.who, stateWords(one, one.task, now))} />}
            </Few>
          </Part>
        )}
        {since.stopped.length === 0 ? null : (
          <Part title="Stopped" count={since.stopped.length}>
            <Few of={since.stopped}>{({ task, at }) => <Entry key={task.key} at={at} onDay={onDay} main={<TaskTitle task={task} openTask={openTask} />} side={by(task.who)} />}</Few>
          </Part>
        )}
      </div>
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
