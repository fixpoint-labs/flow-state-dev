/** A record's data as a tree that folds. Text from the data is only ever drawn as text. */
import { useState } from "react";
import { countText, timeOf } from "./model";

/** Longer text is cut until the user wants it all. */
const LONG = 400;
/** A list shows this many until the user wants more. */
const MANY = 100;

export function JsonTree({ value }: { value: unknown }) {
  return (
    <div className="rx-tree">
      <Branch value={value} depth={0} />
    </div>
  );
}

function Branch({ value, depth }: { value: unknown; depth: number }) {
  const [shown, setShown] = useState(MANY);
  const entries = Object.entries(value as Record<string, unknown>);
  return (
    <ul>
      {entries.slice(0, shown).map(([field, child]) => (
        <Field key={field} field={field} value={child} depth={depth} />
      ))}
      {entries.length <= shown ? null : (
        <li>
          <button type="button" className="rx-more" onClick={() => setShown(shown + MANY)}>
            Show more ({(entries.length - shown).toLocaleString("en-US")} left)
          </button>
        </li>
      )}
    </ul>
  );
}

function Field({ field, value, depth }: { field: string; value: unknown; depth: number }) {
  const holds = typeof value === "object" && value !== null;
  const size = holds ? Object.keys(value).length : 0;
  const [open, setOpen] = useState(depth < 1 && size <= 20);
  if (!holds || size === 0)
    return (
      <li>
        <span className="rx-field">{field}</span> <Leaf field={field} value={value} />
      </li>
    );
  return (
    <li>
      <button type="button" className="rx-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="rx-field">{field}</span>
        <small>{Array.isArray(value) ? countText(size, "entry", "entries") : countText(size, "field")}</small>
      </button>
      {open ? <Branch value={value} depth={depth + 1} /> : null}
    </li>
  );
}

function Leaf({ field, value }: { field: string; value: unknown }) {
  const [whole, setWhole] = useState(false);
  if (typeof value === "string") {
    const cut = value.length > LONG && !whole;
    return (
      <>
        <span data-type="text">{value === "" ? "empty text" : cut ? `${value.slice(0, LONG)}…` : value}</span>
        {value.length > LONG ? (
          <button type="button" className="rx-more" onClick={() => setWhole(!whole)}>
            {cut ? `Show all ${value.length.toLocaleString("en-US")} characters` : "Show less"}
          </button>
        ) : null}
      </>
    );
  }
  const time = timeOf(field, value);
  return (
    <>
      <span data-type={value === null ? "null" : typeof value}>{Array.isArray(value) ? "[ ]" : typeof value === "object" && value !== null ? "{ }" : String(value)}</span>
      {time === undefined ? null : <small> {time.toLocaleString()}</small>}
    </>
  );
}
