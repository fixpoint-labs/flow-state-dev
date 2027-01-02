/** The one way everything on the screens is listed: a titled part, its first few entries, and an entry with its date beside it. */
import { type ReactNode, useState } from "react";
import { Button, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { clock, when } from "./words";
import { sameDay, type Task } from "./rules";

export type Names = (id: string | undefined) => string | undefined;

export function Part({ title, count, none, children }: { title: string; count: number; none?: string; children: ReactNode }) {
  return (
    <section className="tm-part" aria-label={title}>
      <h3>
        {title} <span className="tm-count">{count}</span>
      </h3>
      {count === 0 && none !== undefined ? <p className="tm-quiet">{none}</p> : null}
      {children}
    </section>
  );
}

/** The first few, and a way to the rest. */
export function Few<T>({ of, few = 5, children }: { of: readonly T[]; few?: number; children: (one: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (of.length === 0) return null;
  return (
    <>
      <ul className="tm-list">{(all ? of : of.slice(0, few)).map(children)}</ul>
      {of.length <= few ? null : (
        <Button look="quiet" className="tm-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${of.length - few} more`}
        </Button>
      )}
    </>
  );
}

/** The time for today. For any other day the date, with the time under it: a day can hold many of these. */
const When = ({ at }: { at: number }) => (
  <>
    {when(at)}
    {sameDay(at, Date.now()) ? null : <small>{clock(at)}</small>}
  </>
);

/** One entry. With `onDay`, its date goes to that day. */
export function Entry({ at, main, side, tone, onDay, children }: { at: number; main: ReactNode; side?: ReactNode; tone?: "failed" | "traced"; onDay?: (at: number) => void; children?: ReactNode }) {
  return (
    <li className="tm-entry" data-tone={tone}>
      {onDay === undefined ? (
        <span className="tm-when">
          <When at={at} />
        </span>
      ) : (
        <button type="button" className="tm-when" title="See how it stood then" aria-label={`${sameDay(at, Date.now()) ? "" : `${when(at)}, `}${clock(at)}: see how it stood then`} onClick={() => onDay(at)}>
          <When at={at} />
        </button>
      )}
      <div>
        <p className="tm-main">{main}</p>
        {side === undefined ? null : <p className="tm-side">{side}</p>}
        {children}
      </div>
    </li>
  );
}

/** How the page opens a task. The sample is given none, so its tasks are plain text. */
export type Openers = Partial<Pick<WorkstationLinks, "openTask">>;

/** A task's title, which opens the task where Workstation offers that. */
export function TaskTitle({ task, openTask }: { task: Task } & Openers) {
  if (openTask === undefined) return task.title;
  return (
    <button type="button" className="tm-link" onClick={() => openTask({ sessionId: task.sessionId, taskId: task.id })}>
      {task.title}
    </button>
  );
}
