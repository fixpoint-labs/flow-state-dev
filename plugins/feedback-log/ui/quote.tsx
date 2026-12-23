/** One request as every screen draws it: the customer's words, who and when, and the ways to correct it. */
import { type ReactNode, useId, useState } from "react";
import { dayWords, useLog } from "./api";
import type { RequestLine } from "./rules";
import { newId } from "./shared/page";
import { Button } from "./shared/parts";

/** Pick one from a list, then press: the arrow keys alone change nothing. */
export function Choose({ label, action, children, onPick }: { label: string; action: string; children: ReactNode; onPick: (value: string) => void }) {
  const { busy } = useLog();
  const [value, setValue] = useState("");
  return (
    <form
      className="fl-inline"
      onSubmit={(event) => {
        event.preventDefault();
        onPick(value);
      }}
    >
      <select className="fl-select" aria-label={label} disabled={busy} value={value} onChange={(event) => setValue(event.target.value)}>
        <option value="" disabled>
          {label}
        </option>
        {children}
      </select>
      <Button type="submit" disabled={busy || value === ""}>
        {action}
      </Button>
    </form>
  );
}
const NEW = "new";
/** Pick one of the themes, or name a new one. */
export function ThemePicker({ label, action = "Move", but, onPick }: { label: string; action?: string; but?: string; onPick: (theme: string, title?: string) => void }) {
  const { shown, busy } = useLog();
  const [naming, setNaming] = useState<string>();
  const proposed = shown.review.groups.filter((one) => one.theme.state === "proposed" && one.theme.id !== but);
  if (naming !== undefined)
    return (
      <form
        className="fl-inline"
        onSubmit={(event) => {
          event.preventDefault();
          if (naming.trim() !== "") onPick(newId("theme"), naming);
        }}
      >
        <input className="fl-field" aria-label="Name of the new theme" placeholder="Name of the new theme" value={naming} maxLength={80} autoFocus onChange={(event) => setNaming(event.target.value)} />
        <Button type="submit" disabled={busy || naming.trim() === ""}>
          Create
        </Button>
        <Button look="quiet" onClick={() => setNaming(undefined)}>
          Cancel
        </Button>
      </form>
    );
  return (
    <Choose label={label} action={action} onPick={(value) => (value === NEW ? setNaming("") : onPick(value))}>
      <option value={NEW}>New theme…</option>
      {shown.themes.length === 0 ? null : (
        <optgroup label="Your themes">
          {[...shown.themes].filter((one) => one.id !== but).sort((a, b) => a.title.localeCompare(b.title)).map((one) => (
            <option key={one.id} value={one.id}>
              {one.title}
            </option>
          ))}
        </optgroup>
      )}
      {proposed.length === 0 ? null : (
        <optgroup label="Suggested">
          {proposed.map((one) => (
            <option key={one.theme.id} value={one.theme.id}>
              {one.theme.title}
            </option>
          ))}
        </optgroup>
      )}
    </Choose>
  );
}

/** `heading`: whether the customer is said here, or above a group of theirs. */
export function Quote({ one, heading = true, extra }: { one: RequestLine; heading?: boolean; extra?: ReactNode }) {
  const { act, busy, go } = useLog();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(one.customer?.name ?? "");
  const id = useId();
  // One press while it waits for review. Once it counts, leaving it out is a change like the others.
  const leave = (
    <Button look="quiet" disabled={busy} aria-label={`Leave out: ${one.gist}`} onClick={() => void act({ do: "skip", requests: [one.id] }, "Left out of the log.")}>
      Leave out
    </Button>
  );
  const person = [one.person === one.customer?.name ? "" : one.person].filter(Boolean);
  return (
    <li className="fl-quote">
      <div className="fl-quote-main">
        <blockquote>{one.quote}</blockquote>
        <p className="fl-meta">
          {heading ? one.customer === null ? <span>No name</span> : <strong>{one.customer.name}</strong> : null}
          {person.map((each) => (
            <span key={each}>{each}</span>
          ))}
          <span>{dayWords(one.date)}</span>
          <button type="button" className="fl-link" onClick={() => go({ source: one.source.id, at: one.id })}>
            {one.source.title}
          </button>
        </p>
      </div>
      <div className="fl-quote-acts">
        {extra}
        <Button look="quiet" aria-expanded={open} aria-controls={id} aria-label={`Change: ${one.gist}`} onClick={() => setOpen(!open)}>
          Change
        </Button>
        {one.state === "suggested" ? leave : null}
      </div>
      {open ? (
        <div className="fl-change" id={id}>
          <ThemePicker label="Move to a theme" but={one.theme?.id} onPick={(theme, title) => void act({ do: "move", requests: [one.id], theme, title }, "Moved.").then((held) => held && setOpen(false))} />
          <form
            className="fl-inline"
            onSubmit={(event) => {
              event.preventDefault();
              void act({ do: "said", request: one.id, customer: name }, name.trim() === "" ? "Saved without a customer." : "Customer changed.").then((held) => held && setOpen(false));
            }}
          >
            <label htmlFor={`${id}who`}>Customer</label>
            <input id={`${id}who`} className="fl-field" value={name} maxLength={120} list="fl-customers" onChange={(event) => setName(event.target.value)} />
            <Button type="submit" disabled={busy || name.trim() === (one.customer?.name ?? "")}>
              Set customer
            </Button>
          </form>
          {one.state === "counted" ? leave : null}
        </div>
      ) : null}
    </li>
  );
}
/** The line of release notes that says something shipped, with the heading over it. */
export function Proof({ proof, under, children }: { proof: string; under: string; children?: ReactNode }) {
  return (
    <p className="fl-proof">
      {children}
      {under === "" ? null : <span>{under}</span>}
      <q>{proof}</q>
    </p>
  );
}

/** The names the customer fields offer. Once per screen. */
export function CustomerNames() {
  const { shown } = useLog();
  return (
    <datalist id="fl-customers">
      {shown.customers.slice(0, 500).map((one) => (
        <option key={one.id} value={one.name} />
      ))}
    </datalist>
  );
}

/** Customers that may be one, with the question to settle it. */
export function Doubles({ only }: { only?: ReadonlySet<string> }) {
  const { shown, act, busy } = useLog();
  const list = shown.doubles.filter((one) => only === undefined || (only.has(one.a.id) && only.has(one.b.id)));
  const [all, setAll] = useState(false);
  if (list.length === 0) return null;
  // The fuller name stays.
  const order = (one: (typeof list)[number]) => (one.a.name.length >= one.b.name.length ? [one.a, one.b] : [one.b, one.a]) as [typeof one.a, typeof one.b];
  return (
    <section className="fl-doubles" aria-label="Possible doubles">
      <h3>{list.length === 1 ? "These may be one customer, and count twice" : `${list.length} pairs may be one customer, and count twice`}</h3>
      <ul>
        {(all ? list : list.slice(0, 3)).map((one) => {
          const [keep, other] = order(one);
          return (
            <li key={`${one.a.id} ${one.b.id}`}>
              <span>
                <strong>{keep.name}</strong> and <strong>{other.name}</strong>
                <small>{one.why}</small>
              </span>
              <Button disabled={busy} aria-label={`${other.name} is ${keep.name}`} onClick={() => void act({ do: "mergeCustomer", id: other.id, into: keep.id }, `${other.name} now counts as ${keep.name}.`)}>
                Same
              </Button>
              <Button look="quiet" disabled={busy} aria-label={`${other.name} isn’t ${keep.name}`} onClick={() => void act({ do: "keepApart", id: keep.id, from: other.id }, "Kept apart.")}>
                Different
              </Button>
            </li>
          );
        })}
      </ul>
      {!all && list.length > 3 ? (
        <Button look="quiet" onClick={() => setAll(true)}>
          Show all {list.length}
        </Button>
      ) : null}
    </section>
  );
}
