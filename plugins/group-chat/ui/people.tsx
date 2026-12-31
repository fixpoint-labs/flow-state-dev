/** Choosing who is in a chat. */
import { useState } from "react";
import type { Person } from "./api";
import { Face } from "./parts";
import { MOST_PEOPLE } from "./rules";

/** Past this many, a box finds one by name. */
const MANY = 9;

export function PeoplePicker({ people, chosen, onChange, busy }: { people: readonly Person[]; chosen: readonly string[]; onChange: (ids: readonly string[]) => void; busy?: boolean }) {
  const [find, setFind] = useState("");
  const words = find.trim().toLowerCase();
  // Whoever is chosen stays in sight, whatever is typed.
  const shown = people.filter((one) => chosen.includes(one.id) || `${one.name} ${one.about}`.toLowerCase().includes(words));
  const full = chosen.length >= MOST_PEOPLE;
  return (
    <div className="gc-picker">
      {people.length > MANY ? <input type="search" className="wsp-field" aria-label="Find a teammate" placeholder="Find a teammate" value={find} onChange={(event) => setFind(event.target.value)} /> : null}
      <ul className="gc-people" aria-label="Teammates">
        {shown.map((one) => {
          const on = chosen.includes(one.id);
          return (
            <li key={one.id}>
              <button type="button" aria-pressed={on} disabled={busy || (full && !on)} title={one.about} onClick={() => onChange(on ? chosen.filter((id) => id !== one.id) : [...chosen, one.id])}>
                <Face who={one} />
                <span>
                  <strong>{one.name}</strong>
                  <small>{one.about}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 ? <p className="gc-quiet">No teammate matches "{find}".</p> : null}
      {full ? <p className="gc-quiet">A group chat holds {MOST_PEOPLE} teammates at most.</p> : null}
    </div>
  );
}
