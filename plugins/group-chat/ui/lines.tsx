/** A chat's lines: what the user wrote, who was asked to answer, and what they said. */
import type { ReactNode } from "react";
import { Button, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Person } from "./api";
import { Face, listed, Said } from "./parts";
import type { Opened, Picked, Reply, Started } from "./words";
import { OPENED, PICKED, REPLY } from "./words";

/** One entry of the chat's conversation, as this screen draws it. `at` is when it was said; the made-up chat has none. */
export type Entry = { readonly id: string; readonly at?: number } & (
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "opened"; readonly value: Opened }
  | { readonly kind: "picked"; readonly value: Picked }
  | { readonly kind: "reply"; readonly value: Reply }
);

type Item = { readonly id: string; readonly ts: number; readonly type: string; readonly role?: string; readonly dataType?: string; readonly value?: unknown; readonly content?: readonly { readonly text?: string }[] };
const KINDS: Record<string, "opened" | "picked" | "reply"> = { [OPENED]: "opened", [PICKED]: "picked", [REPLY]: "reply" };
export function entriesOf(items: readonly unknown[]): readonly Entry[] {
  return (items as readonly Item[]).flatMap((item): Entry[] => {
    if (item.type === "message" && item.role === "user") return [{ id: item.id, at: item.ts, kind: "user", text: (item.content ?? []).map(({ text }) => text ?? "").join("") }];
    const kind = item.type === "data" ? KINDS[item.dataType ?? ""] : undefined;
    return kind === undefined ? [] : [{ id: item.id, at: item.ts, kind, value: item.value } as Entry];
  });
}

/** When a line was said. Out of sight where the line before came just ahead of it, until the line is pointed at. */
function Time({ at, timed }: { at?: number; timed?: boolean }) {
  return at === undefined ? null : (
    <time className="gc-time" data-timed={timed || undefined} dateTime={new Date(at).toISOString()}>
      {new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}

/** Someone's line, under their name. */
export function Spoken({ who, note, time, children }: { who: Person; note?: string; time?: ReactNode; children: ReactNode }) {
  return (
    <article className="gc-spoken" aria-label={who.name}>
      <Face who={who} />
      <div>
        <header>
          <strong>{who.name}</strong>
          {who.usual === undefined ? null : <small>{who.usual}</small>}
          {note === undefined ? null : <small>{note}</small>}
          {time}
        </header>
        {children}
      </div>
    </article>
  );
}

const lower = (words: string) => (/^[A-Z][a-z ]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words).replace(/[.\s]+$/, "");

/** Who was asked to answer. When nobody was and it is the last thing that happened, the user can ask someone. */
function Asked({ value, time, of, people, onAsk }: { value: Picked; time: ReactNode; of: (id: string) => Person; people: readonly Person[]; onAsk?: (id: string) => void }) {
  const names = value.people.map(({ id }) => of(id).name);
  if (names.length > 0) {
    if (value.named) return <p className="gc-asked">You asked {listed(names)}. {time}</p>;
    return (
      <p className="gc-asked">
        Asked{" "}
        {value.people.map(({ id, why }, i) => (
          <span key={id}>
            {i === 0 ? "" : i === value.people.length - 1 ? " and " : ", "}
            <b>{of(id).name}</b>
            {why === "" ? "" : ` (${lower(why)})`}
          </span>
        ))}
        . {time}
      </p>
    );
  }
  return (
    <div className="gc-asked" data-problem={value.problem === undefined ? undefined : true}>
      <p>{value.problem === undefined ? "Nobody needed to answer this." : `Who answers couldn't be chosen: ${lower(value.problem)}.`} {time}</p>
      {onAsk === undefined ? null : (
        <p>
          Ask{" "}
          {people.map((one) => (
            <Button key={one.id} look="quiet" onClick={() => onAsk(one.id)}>
              {one.name}
            </Button>
          ))}
        </p>
      )}
    </div>
  );
}

/** The tasks someone started in a turn, each opening where every task in Workstation does. A task is a teammate's, whatever one of it is called in the chat. */
function Tasks({ tasks, of, onTask }: { tasks: readonly Started[]; of: (id: string) => Person; onTask?: OpenTask }) {
  return (
    <ul className="gc-tasks" aria-label="Tasks started">
      {tasks.map(({ session, id, title, to }) => (
        <li key={id}>
          <button type="button" onClick={() => onTask?.({ sessionId: session, taskId: id })}>
            <b>{title}</b>
            {to === "" ? null : <small>{of(to).usual ?? of(to).name}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
}
type OpenTask = WorkstationPageProps["openTask"];

export function Line({ entry, timed, of, people, last, onAsk, onTask, mine }: {
  entry: Entry;
  /** Whether its time is in sight. */
  timed?: boolean;
  of: (id: string) => Person;
  people: readonly Person[];
  /** Whether it is the chat's last line. */
  last?: boolean;
  /** Given since the user's own last line, while nobody has the word. */
  onAsk?: (id: string) => void;
  onTask?: OpenTask;
  mine?: Record<string, string>;
}) {
  const time = <Time at={entry.at} timed={timed} />;
  if (entry.kind === "user") {
    return (
      <div className="gc-sent" {...mine}>
        {time}
        <div className="gc-mine">
          <span className="wsp-hidden">You: </span>
          {entry.text}
        </div>
      </div>
    );
  }
  if (entry.kind === "picked") return <Asked value={entry.value} time={time} of={of} people={people} onAsk={last ? onAsk : undefined} />;
  const who = of(entry.value.by);
  if (entry.kind === "opened") {
    return (
      <Spoken who={who} note="opened this chat" time={time}>
        <Said id={entry.id} text={entry.value.text} />
      </Spoken>
    );
  }
  const { text, problem, to, after, tasks = [], talked } = entry.value;
  const ask = onAsk !== undefined && people.some(({ id }) => id === who.id) ? () => onAsk(who.id) : undefined;
  if (problem === undefined) {
    return (
      <Spoken who={who} note={to !== undefined ? `to ${of(to).name}` : after !== undefined ? `after “${after}”` : undefined} time={time}>
        {text === "" ? null : <Said id={entry.id} text={text} />}
        {tasks.length === 0 ? null : <Tasks tasks={tasks} of={of} onTask={onTask} />}
        {talked && ask !== undefined ? (
          <p className="gc-act">
            <Button look="quiet" title={`${who.name} was brought in by a teammate, so it could only talk. This has it act on your message.`} onClick={ask}>
              Have {who.name} act on this
            </Button>
          </p>
        ) : null}
      </Spoken>
    );
  }
  return (
    <div className="gc-asked" data-problem>
      <p>
        <b>{who.name}</b> didn't answer: {lower(problem)}. {time}
      </p>
      {ask === undefined ? null : (
        <p>
          <Button look="quiet" onClick={ask}>
            Ask again
          </Button>
        </p>
      )}
      {tasks.length === 0 ? null : <Tasks tasks={tasks} of={of} onTask={onTask} />}
    </div>
  );
}
