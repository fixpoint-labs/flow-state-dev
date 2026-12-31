/** A chat's lines: what the user wrote, who was asked to answer, and what they said. */
import type { ReactNode } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Person } from "./api";
import { Face, listed, Said } from "./parts";
import type { Opened, Picked, Reply } from "./words";
import { OPENED, PICKED, REPLY } from "./words";

/** One entry of the chat's conversation, as this screen draws it. */
export type Entry =
  | { readonly id: string; readonly kind: "user"; readonly text: string }
  | { readonly id: string; readonly kind: "opened"; readonly value: Opened }
  | { readonly id: string; readonly kind: "picked"; readonly value: Picked }
  | { readonly id: string; readonly kind: "reply"; readonly value: Reply };

type Item = { readonly id: string; readonly type: string; readonly role?: string; readonly dataType?: string; readonly value?: unknown; readonly content?: readonly { readonly text?: string }[] };
const KINDS: Record<string, "opened" | "picked" | "reply"> = { [OPENED]: "opened", [PICKED]: "picked", [REPLY]: "reply" };
export function entriesOf(items: readonly unknown[]): readonly Entry[] {
  return (items as readonly Item[]).flatMap((item): Entry[] => {
    if (item.type === "message" && item.role === "user") return [{ id: item.id, kind: "user", text: (item.content ?? []).map(({ text }) => text ?? "").join("") }];
    const kind = item.type === "data" ? KINDS[item.dataType ?? ""] : undefined;
    return kind === undefined ? [] : [{ id: item.id, kind, value: item.value } as Entry];
  });
}

/** Someone's line, under their name. */
export function Spoken({ who, note, children }: { who: Person; note?: string; children: ReactNode }) {
  return (
    <article className="gc-spoken" aria-label={who.name}>
      <Face who={who} />
      <div>
        <header>
          <strong>{who.name}</strong>
          {note === undefined ? null : <small>{note}</small>}
        </header>
        {children}
      </div>
    </article>
  );
}

const lower = (words: string) => (/^[A-Z][a-z ]/.test(words) ? words.charAt(0).toLowerCase() + words.slice(1) : words).replace(/[.\s]+$/, "");

/** Who was asked to answer. When nobody was and it is the last thing that happened, the user can ask someone. */
function Asked({ value, of, people, onAsk }: { value: Picked; of: (id: string) => Person; people: readonly Person[]; onAsk?: (id: string) => void }) {
  const names = value.people.map(({ id }) => of(id).name);
  if (names.length > 0) {
    if (value.named) return <p className="gc-asked">You asked {listed(names)}.</p>;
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
        .
      </p>
    );
  }
  return (
    <div className="gc-asked" data-problem={value.problem === undefined ? undefined : true}>
      <p>{value.problem === undefined ? "Nobody needed to answer this." : `Who answers couldn't be chosen: ${lower(value.problem)}.`}</p>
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

export function Line({ entry, of, people, onAsk, mine }: {
  entry: Entry;
  of: (id: string) => Person;
  people: readonly Person[];
  /** Given on the chat's last line while nobody has the word. */
  onAsk?: (id: string) => void;
  mine?: Record<string, string>;
}) {
  if (entry.kind === "user") {
    return (
      <div className="gc-mine" {...mine}>
        <span className="wsp-hidden">You: </span>
        {entry.text}
      </div>
    );
  }
  if (entry.kind === "picked") return <Asked value={entry.value} of={of} people={people} onAsk={onAsk} />;
  const who = of(entry.value.by);
  if (entry.kind === "opened") {
    return (
      <Spoken who={who} note="opened this chat">
        <Said id={entry.id} text={entry.value.text} />
      </Spoken>
    );
  }
  const { text, problem } = entry.value;
  if (problem === undefined) {
    return (
      <Spoken who={who}>
        <Said id={entry.id} text={text} />
      </Spoken>
    );
  }
  return (
    <div className="gc-asked" data-problem>
      <p>
        <b>{who.name}</b> didn't answer: {lower(problem)}.
      </p>
      {onAsk === undefined || !people.some(({ id }) => id === who.id) ? null : (
        <p>
          <Button look="quiet" onClick={() => onAsk(who.id)}>
            Ask again
          </Button>
        </p>
      )}
    </div>
  );
}
