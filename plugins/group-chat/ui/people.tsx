/** Choosing who is in a chat, and setting them up for it: a name, instructions, and more copies of one teammate. */
import { Button, newId } from "@flow-state-dev/workstation/plugin-ui";
import { useId, useState } from "react";
import { inChat, type Person, type Team } from "./api";
import { Face } from "./parts";
import { checkGroup, FEWEST, type Group, LONGEST_INSTRUCTIONS, LONGEST_NAME, MOST_PEOPLE, Refused, type Setup, tagOf, teammateOf } from "./rules";

/** Past this many, a box finds one by name. */
const MANY = 9;

/** Why a chat can't have `group`, in words for the user, or nothing. */
export function wrongWith(group: Group, team: Team): string | undefined {
  if (group.people.length < FEWEST) return `Pick at least ${FEWEST} teammates`;
  try {
    checkGroup(group, (id) => team.of(id).name);
    return undefined;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return error.message;
  }
}

/** `group` without those `gone` picks out, and without what was written for them. */
function without({ people, setup }: Group, gone: (id: string) => boolean): Group {
  return { people: people.filter((id) => !gone(id)), setup: Object.fromEntries(Object.entries(setup).filter(([id]) => people.includes(id) && !gone(id))) };
}
/** One more of a teammate, right after the others of it, with a name nobody in the chat has. */
function another(group: Group, teammate: string, team: Team): { readonly group: Group; readonly id: string } {
  const id = `${teammate}#${newId("copy").slice(-8)}`;
  const names = group.people.map((one) => inChat(team, group)(one).name.toLowerCase());
  let n = 2;
  while (names.includes(`${team.of(teammate).name} ${n}`.toLowerCase())) n++;
  const after = group.people.findLastIndex((one) => teammateOf(one) === teammate) + 1;
  return { id, group: { people: [...group.people.slice(0, after), id, ...group.people.slice(after)], setup: { ...group.setup, [id]: { name: `${team.of(teammate).name} ${n}`, instructions: "" } } } };
}

export function PeoplePicker({ team, group, onChange, busy }: { team: Team; group: Group; onChange: (group: Group) => void; busy?: boolean }) {
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<string>();
  const { people } = group;
  const isIn = (id: string) => people.some((one) => teammateOf(one) === id);
  // One who can't be offered stays here while it is in the chat, and so does one who left the team.
  const all = [...new Set(people.map(teammateOf))].filter((id) => !team.all.some((one) => one.id === id && one.offered)).map(team.of).concat(team.all.filter(({ offered }) => offered));
  const words = find.trim().toLowerCase();
  // Whoever is chosen stays in sight, whatever is typed.
  const shown = all.filter((one) => isIn(one.id) || `${one.name} ${one.about}`.toLowerCase().includes(words));
  const full = people.length >= MOST_PEOPLE;
  return (
    <div className="gc-picker">
      {all.length > MANY ? <input type="search" className="wsp-field" aria-label="Find a teammate" placeholder="Find a teammate" value={find} onChange={(event) => setFind(event.target.value)} /> : null}
      <ul className="gc-people" aria-label="Teammates">
        {shown.map((one) => {
          const on = isIn(one.id);
          return (
            <li key={one.id}>
              <button type="button" aria-pressed={on} disabled={busy || (full && !on)} title={one.about} onClick={() => onChange(on ? without(group, (id) => teammateOf(id) === one.id) : { ...without(group, () => false), people: [...people, one.id] })}>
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
      {people.length === 0 ? null : (
        <ul className="gc-seats" aria-label="In this chat">
          {people.map((id) => (
            <Seat
              key={id}
              who={inChat(team, group)(id)}
              setup={group.setup[id]}
              open={open === id}
              busy={busy}
              onOpen={(now) => setOpen(now ? id : undefined)}
              onSetup={(setup) => onChange({ people, setup: { ...group.setup, [id]: setup } })}
              onCopy={full ? undefined : () => {
                const next = another(group, teammateOf(id), team);
                onChange(next.group);
                setOpen(next.id);
              }}
              onRemove={people.filter((one) => teammateOf(one) === teammateOf(id)).length > 1 ? () => onChange(without(group, (one) => one === id)) : undefined}
            />
          ))}
        </ul>
      )}
      {full ? <p className="gc-quiet">A group chat holds {MOST_PEOPLE} teammates at most.</p> : null}
    </div>
  );
}

/** One of the chat: what it is called there and told for it. */
function Seat({ who, setup, open, busy, onOpen, onSetup, onCopy, onRemove }: {
  who: Person;
  setup: Setup | undefined;
  open: boolean;
  busy?: boolean;
  onOpen: (open: boolean) => void;
  onSetup: (setup: Setup) => void;
  onCopy?: () => void;
  /** Given while there are more of the same teammate: the last one leaves by its button above. */
  onRemove?: () => void;
}) {
  const form = useId();
  const told = setup?.instructions.trim() ?? "";
  const { name = "", instructions = "" } = setup ?? {};
  return (
    <li>
      <div className="gc-seat">
        <Face who={who} small />
        <span>
          <strong>{who.name}</strong>
          {who.usual === undefined ? null : <small>{who.usual}</small>}
          {told === "" ? null : <small title={told}>{told}</small>}
        </span>
        <Button look="quiet" aria-expanded={open} aria-controls={open ? form : undefined} aria-label={`Instructions for ${who.name}`} disabled={busy} onClick={() => onOpen(!open)}>
          Instructions
        </Button>
        <Button look="quiet" aria-label={`Add a copy of ${who.name}`} disabled={busy || onCopy === undefined} onClick={onCopy}>
          Add a copy
        </Button>
        {onRemove === undefined ? null : (
          <Button look="quiet" aria-label={`Remove ${who.name}`} disabled={busy} onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
      {open ? (
        <div className="gc-setup" id={form}>
          <label>
            Name in this chat
            <input className="wsp-field" maxLength={LONGEST_NAME} autoFocus disabled={busy} placeholder={tagOf(who.id) === "" ? (who.usual ?? who.name) : ""} value={name} onFocus={(event) => event.target.select()} onChange={(event) => onSetup({ name: event.target.value, instructions })} />
          </label>
          <label>
            Instructions for this chat
            <textarea className="wsp-field" rows={3} maxLength={LONGEST_INSTRUCTIONS} disabled={busy} placeholder="Look only at what could go wrong, and say how likely each is." value={instructions} onChange={(event) => onSetup({ name, instructions: event.target.value })} />
          </label>
        </div>
      ) : null}
    </li>
  );
}
