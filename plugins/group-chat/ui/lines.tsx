/** A chat's lines: what the user wrote, who was asked to answer, and what they said. */
import { createContext, useContext } from "react";
import type { ItemLine } from "@flow-state-dev/react";
import { Button, ChatSpeaker, ChatTime, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Person } from "./api";
import { listed, member } from "./parts";
import type { Opened, Picked, Reply, Started } from "./words";
import { OPENED, PICKED, REPLY } from "./words";

/** One entry of the chat's conversation, as this screen draws it. */
export type Entry =
  | { readonly id: string; readonly kind: "user"; readonly text: string }
  | { readonly id: string; readonly kind: "opened"; readonly value: Opened }
  | { readonly id: string; readonly kind: "picked"; readonly value: Picked }
  | { readonly id: string; readonly kind: "reply"; readonly value: Reply };

const KINDS: Record<string, "opened" | "picked" | "reply"> = { [OPENED]: "opened", [PICKED]: "picked", [REPLY]: "reply" };
export function entriesOf(lines: readonly ItemLine[]): readonly Entry[] {
  return lines.flatMap((line): Entry[] => {
    if (line.kind === "user") return [{ id: line.id, kind: "user", text: "" }];
    const kind = line.kind === "data" ? KINDS[line.item.dataType] : undefined;
    return kind === undefined ? [] : [{ id: line.id, kind, value: (line as { item: { value: unknown } }).item.value } as Entry];
  });
}

/** What the chat's own entries need of the screen they are on. */
export const GroupContext = createContext<{
  of: (id: string) => Person;
  people: readonly Person[];
  /** The entries beside which someone can be asked. */
  askable: ReadonlySet<string>;
  ask: (id: string) => void;
  openTask?: OpenTask;
}>({ of: (id) => { throw new Error(id); }, people: [], askable: new Set(), ask: () => {} });
function Card({ item }: { item: { id: string; dataType: string; value: unknown } }) {
  const { of, people, askable, ask, openTask } = useContext(GroupContext);
  return <Line entry={{ id: item.id, kind: KINDS[item.dataType], value: item.value } as Entry} of={of} people={people} onAsk={askable.has(item.id) ? ask : undefined} onTask={openTask} />;
}
export const CARDS = { [OPENED]: Card, [PICKED]: Card, [REPLY]: Card };

const lower = (words: string) => (/^[A-Z][a-z ]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words).replace(/[.\s]+$/, "");

/** Who was asked to answer. When nobody was and it is the last thing that happened, the user can ask someone. */
function Asked({ value, of, people, onAsk }: { value: Picked; of: (id: string) => Person; people: readonly Person[]; onAsk?: (id: string) => void }) {
  const names = value.people.map(({ id }) => of(id).name);
  if (names.length > 0) {
    if (value.named) return <p className="gc-asked">You asked {listed(names)}. <ChatTime /></p>;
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
        . <ChatTime />
      </p>
    );
  }
  return (
    <div className="gc-asked" data-problem={value.problem === undefined ? undefined : true}>
      <p>{value.problem === undefined ? "Nobody needed to answer this." : `Who answers couldn't be chosen: ${lower(value.problem)}.`} <ChatTime /></p>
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

export function Line({ entry, of, people, onAsk, onTask }: {
  entry: Entry;
  of: (id: string) => Person;
  people: readonly Person[];
  /** Given since the user's own last line, while nobody has the word. */
  onAsk?: (id: string) => void;
  onTask?: OpenTask;
}) {
  if (entry.kind === "user") {
    return (
      <div className="gc-mine">
        <span className="wsp-hidden">You: </span>
        {entry.text}
      </div>
    );
  }
  if (entry.kind === "picked") return <Asked value={entry.value} of={of} people={people} onAsk={onAsk} />;
  const who = of(entry.value.by);
  if (entry.kind === "opened") {
    return (
      <ChatSpeaker who={member(who)} note="opened this chat" text={entry.value.text} />
    );
  }
  const { text, problem, to, after, tasks = [], talked } = entry.value;
  const ask = onAsk !== undefined && people.some(({ id }) => id === who.id) ? () => onAsk(who.id) : undefined;
  if (problem === undefined) {
    return (
      <ChatSpeaker who={member(who)} note={[who.usual, to !== undefined ? `to ${of(to).name}` : after !== undefined ? `after “${after}”` : undefined].filter((word) => word !== undefined).join(" · ") || undefined} text={text}>
        {tasks.length === 0 ? null : <Tasks tasks={tasks} of={of} onTask={onTask} />}
        {talked && ask !== undefined ? (
          <p className="gc-act">
            <Button look="quiet" title={`${who.name} was brought in by a teammate, so it could only talk. This has it act on your message.`} onClick={ask}>
              Have {who.name} act on this
            </Button>
          </p>
        ) : null}
      </ChatSpeaker>
    );
  }
  return (
    <div className="gc-asked" data-problem>
      <p>
        <b>{who.name}</b> didn't answer: {lower(problem)}. <ChatTime />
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
