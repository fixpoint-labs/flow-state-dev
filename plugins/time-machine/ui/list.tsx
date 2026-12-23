/** The one way everything on the screens is listed: a titled part, its first few entries, and an entry with its date beside it. */
import { type ReactNode, useState } from "react";
import { Button } from "./shared/parts";
import type { Openers } from "./shared/page";
import type { Task } from "./rules";
import { when } from "./words";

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

/** One entry. With `onDay`, its date goes to that day. */
export function Entry({ at, main, side, tone, onDay, children }: { at: number; main: ReactNode; side?: ReactNode; tone?: "you" | "failed" | "traced"; onDay?: (at: number) => void; children?: ReactNode }) {
  return (
    <li className="tm-entry" data-tone={tone}>
      {onDay === undefined ? (
        <span className="tm-when">{when(at)}</span>
      ) : (
        <button type="button" className="tm-when" title="See how it stood then" aria-label={`${when(at)}: see how it stood then`} onClick={() => onDay(at)}>
          {when(at)}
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

/** A task's title, which opens the task where Teammates offers that. */
export function TaskTitle({ task, openTask }: { task: Task } & Openers) {
  if (openTask === undefined) return task.title;
  return (
    <button type="button" className="tm-link" onClick={() => openTask({ sessionId: task.sessionId, taskId: task.id })}>
      {task.title}
    </button>
  );
}
