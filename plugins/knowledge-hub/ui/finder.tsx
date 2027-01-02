/** Finding a note: by its words, or by what it is. The list beside the page and the page's own on a narrow screen. */
import { useState } from "react";
import { type Hub, useFind } from "./api";
import { oneLine, type Type } from "./rules";

const GROUPS: Record<Type, string> = { project: "Projects", topic: "Topics", decision: "Decisions", goal: "Goals", person: "People", memory: "Things to remember", journal: "Journal" };
/** A group shows this many until the user wants all. */
const SHORT = 8;

export function Finder({ hub, open, onOpen }: { hub: Hub; open?: string; onOpen: (item: string) => void }) {
  const [words, setWords] = useState("");
  const [whole, setWhole] = useState<readonly string[]>([]);
  const found = useFind(words);
  const byId = new Map(hub.notes.map((one) => [one.id, one]));
  const line = (one: Hub["notes"][number]) => (
    <li key={one.id}>
      <button type="button" title={one.about || one.title} aria-current={one.id === open ? "page" : undefined} onClick={() => onOpen(one.id)}>
        {one.title}
      </button>
    </li>
  );
  /** A capture is read where it stands: in its note, the inbox, or among those set aside. */
  const where = (one: { state: string; notes: readonly string[] }) => (one.state === "waiting" ? "inbox" : one.state === "aside" ? "aside" : (one.notes.find((id) => byId.has(id)) ?? "work"));
  return (
    <div className="kh-finder">
      <input type="search" className="wsp-field" aria-label="Search the hub" placeholder="Search" maxLength={400} value={words} onChange={(event) => setWords(event.target.value)} />
      {words.trim() !== "" ? (
        found === undefined ? (
          <p className="kh-quiet" role="status">
            Searching
          </p>
        ) : found.notes.length + found.captures.length === 0 ? (
          <p className="kh-quiet" role="status">
            Nothing holds those words.
          </p>
        ) : (
          <>
            {found.notes.length === 0 ? null : (
              <section aria-label="Notes found">
                <h3>Notes</h3>
                <ul>{found.notes.flatMap((id) => (byId.has(id) ? [line(byId.get(id)!)] : []))}</ul>
              </section>
            )}
            {found.captures.length === 0 ? null : (
              <section aria-label="Captures found">
                <h3>In your own words</h3>
                <ul>
                  {found.captures.map((one) => (
                    <li key={one.id}>
                      <button type="button" title={oneLine(one.text, 300)} onClick={() => onOpen(where(one))}>
                        {oneLine(one.text, 90)}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )
      ) : hub.notes.length === 0 ? (
        <p className="kh-quiet">Your notes will be listed here.</p>
      ) : (
        (Object.keys(GROUPS) as Type[]).map((type) => {
          const all = hub.notes.filter((one) => one.type === type);
          if (all.length === 0) return null;
          // The open one is always there to see.
          const shown = whole.includes(type) ? all : all.filter((one, at) => at < SHORT || one.id === open);
          return (
            <section key={type} aria-label={GROUPS[type]}>
              <h3>{GROUPS[type]}</h3>
              <ul>{shown.map(line)}</ul>
              {shown.length === all.length ? null : (
                <button type="button" className="kh-link" onClick={() => setWhole([...whole, type])}>
                  Show all {all.length}
                </button>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
