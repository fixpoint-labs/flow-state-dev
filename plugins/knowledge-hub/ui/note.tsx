/** One note: its text, what it was made from, what it leads to, and its earlier versions. */
import { type FormEvent, type ReactNode, useState } from "react";
import { Button, Loading, newId, Problem, UseInConversation } from "@flow-state-dev/workstation/plugin-ui";
import { ago, capital, exactly, hasDraft, useDraft, useHubPage, useNote } from "./api";
import { CaptureCard } from "./capture";
import { Markdown } from "./document";
import { type Capture, goesAlong, type Head, LONGEST, many, type Note, type Past, TYPES } from "./rules";

export function NoteView({ id }: { id: string }) {
  const { value, failed, refresh } = useNote(id);
  const { hub, act, busy, go } = useHubPage();
  const [editing, setEditing] = useState(() => hasDraft(id));
  if (value === undefined) return failed === undefined ? <Loading label="Loading the note" /> : <Problem onRetry={refresh}>This note didn’t load.</Problem>;
  const { note } = value;
  if (note === null)
    return (
      <p className="kh-quiet">
        This note isn’t here any more.{" "}
        <button type="button" className="kh-link" onClick={() => go("inbox")}>
          Go to the inbox
        </button>
      </p>
    );
  if (editing)
    return (
      <Editor
        key={note.id}
        note={note}
        onDone={() => {
          refresh();
          setEditing(false);
        }}
      />
    );
  const related = value.related.flatMap(({ id: other, why }) => hub.notes.filter((one) => one.id === other).map((one) => ({ ...one, why })));
  const yours = hub.notes.find((one) => one.id === note.id)?.yours ?? true;
  return (
    <article className="kh-note" aria-label={note.title}>
      <header>
        <h2>{note.title}</h2>
        <span className="kh-meta">
          <b data-kind={note.type}>{note.type}</b>
          {note.tags.map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
          <time dateTime={new Date(note.changed).toISOString()} title={exactly(note.changed)}>
            {note.version === 1 ? "Written" : "Changed"} by {note.by === "you" ? "you" : "the Librarian"} {ago(note.changed)}
          </time>
        </span>
        <span className="kh-acts">
          {goesAlong(note) ? <UseInConversation mention="knowledge-hub" item={note.id} title={note.title} /> : null}
          <Button onClick={() => setEditing(true)}>Edit</Button>
        </span>
      </header>
      {yours ? null : (
        <p className="kh-team">
          <span>This began with what your team found or said. They can look it up, and it isn’t named among what the hub covers until you say it’s right.</span>
          <Button disabled={busy} onClick={() => void act("edit", { do: "confirmNote", id: note.id })}>
            It’s right
          </Button>
        </p>
      )}
      {note.body === "" ? <p className="kh-quiet">This note has no text yet.</p> : <Markdown>{note.body}</Markdown>}
      {related.length === 0 ? null : (
        <section aria-label="Related notes">
          <h3>Related</h3>
          <Heads notes={related} />
        </section>
      )}
      {value.sources.length === 0 ? null : <Sources note={note} sources={value.sources} refresh={refresh} />}
      {note.past.length === 0 ? null : <History note={note} refresh={refresh} />}
      <Manage note={note} />
    </article>
  );
}

export const Heads = ({ notes }: { notes: readonly (Head & { readonly why?: string })[] }) => {
  const { go } = useHubPage();
  return (
    <ul className="kh-heads">
      {notes.map((one) => (
        <li key={one.id}>
          <button type="button" onClick={() => go(one.id)}>
            <strong>{one.title}</strong>
            {(one.why || one.about) === "" ? null : <small>{one.why || one.about}</small>}
          </button>
        </li>
      ))}
    </ul>
  );
};

function Sources({ note, sources, refresh }: { note: Note; sources: readonly Capture[]; refresh: () => void }) {
  const { act, busy } = useHubPage();
  return (
    <details>
      <summary>Made from {many(sources.length, "capture")}</summary>
      <ul className="kh-captures" aria-label={`What “${note.title}” was made from`}>
        {sources.map((one) => (
          <CaptureCard key={one.id} capture={one}>
            <Button look="quiet" disabled={busy} title="To be filed again. What the note says stays." onClick={() => void act("edit", { do: "putBack", id: one.id }).then(refresh)}>
              File again
            </Button>
          </CaptureCard>
        ))}
      </ul>
    </details>
  );
}

function History({ note, refresh }: { note: Note; refresh: () => void }) {
  const { act, busy } = useHubPage();
  const [shown, setShown] = useState<Past>();
  return (
    <details>
      <summary>{many(note.past.length, "earlier version")}</summary>
      <ul className="kh-history">
        {[...note.past].reverse().map((one) => (
          <li key={one.version}>
            <span className="kh-foot">
              <span title={exactly(one.at)}>
                By {one.by === "you" ? "you" : "the Librarian"}, {ago(one.at)}
              </span>
              <span className="kh-acts">
                <Button look="quiet" aria-expanded={shown?.version === one.version} onClick={() => setShown(shown?.version === one.version ? undefined : one)}>
                  {shown?.version === one.version ? "Hide" : "Show"}
                </Button>
                <Button look="quiet" disabled={busy} onClick={() => void act("edit", { do: "restoreNote", id: note.id, version: one.version }).then(refresh)}>
                  Restore
                </Button>
              </span>
            </span>
            {shown?.version === one.version ? (
              <div className="kh-past">
                {one.title === note.title ? null : <strong>{one.title}</strong>}
                <Markdown>{one.body}</Markdown>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Manage({ note }: { note: Note }) {
  const { hub, act, busy, go } = useHubPage();
  const [into, setInto] = useState("");
  const [sure, setSure] = useState(false);
  const others = [...hub.notes].filter((one) => one.id !== note.id).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <details>
      <summary>Join or delete</summary>
      <div className="kh-manage">
        {others.length === 0 ? null : (
          <label>
            Put this note into another
            <span>
              <select className="wsp-field" value={into} onChange={(event) => setInto(event.target.value)}>
                <option value="">Choose a note</option>
                {others.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.title}
                  </option>
                ))}
              </select>
              <Button disabled={busy || into === ""} onClick={() => void act("edit", { do: "mergeNote", id: note.id, into }).then((ok) => ok && go(into))}>
                Join them
              </Button>
            </span>
          </label>
        )}
        {sure ? (
          <span className="kh-acts" role="group" aria-label="Delete this note?">
            <span>Its text and history go for good. What it was made from is set aside.</span>
            <Button look="danger" disabled={busy} onClick={() => void act("edit", { do: "removeNote", id: note.id }).then((ok) => ok && go("inbox"))}>
              Delete it
            </Button>
            <Button look="quiet" onClick={() => setSure(false)}>
              Keep it
            </Button>
          </span>
        ) : (
          <Button look="danger" onClick={() => setSure(true)}>
            Delete this note
          </Button>
        )}
      </div>
    </details>
  );
}

interface Written {
  readonly version: number;
  readonly title: string;
  readonly type: string;
  readonly about: string;
  readonly tags: string;
  readonly body: string;
}
/** Write a note, or change one. What is typed is kept until it is saved or given up. */
export function Editor({ note, onDone }: { note?: Note; onDone?: () => void }) {
  const { act, busy, go } = useHubPage();
  const about = note?.id ?? "new";
  const [draft, setDraft, clear] = useDraft<Written>(about, { version: note?.version ?? 0, title: note?.title ?? "", type: note?.type ?? "topic", about: note?.about ?? "", tags: note?.tags.join(", ") ?? "", body: note?.body ?? "" });
  const [id] = useState(() => note?.id ?? newId("n"));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const says = { id, title: draft.title, type: draft.type, about: draft.about, tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean), body: draft.body };
    if (!(await act("edit", note === undefined ? { do: "newNote", ...says } : { do: "saveNote", version: draft.version, ...says }))) return;
    clear();
    if (note === undefined) go(id);
    else onDone!();
  };
  const field = (label: string, name: "title" | "about" | "tags", most: number, hint?: string): ReactNode => (
    <label>
      {label}
      <input className="wsp-field" value={draft[name]} maxLength={most} placeholder={hint} required={name === "title"} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
    </label>
  );
  return (
    <form className="kh-edit" onSubmit={(event) => void save(event)}>
      <div>
        {field("Title", "title", LONGEST.title)}
        <label>
          What it is
          <select className="wsp-field" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })}>
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {capital(type)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {field("In one sentence", "about", LONGEST.about, "Shown in lists, and used to find it")}
      <label>
        Text
        <textarea className="wsp-field" rows={16} maxLength={LONGEST.body} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
      </label>
      {field("Tags", "tags", 400, "pricing, launch")}
      <span className="kh-acts">
        <Button type="submit" look="primary" disabled={busy || draft.title.trim() === ""}>
          Save
        </Button>
        <Button
          look="quiet"
          onClick={() => {
            clear();
            if (note === undefined) go("inbox");
            else onDone!();
          }}
        >
          Discard
        </Button>
      </span>
    </form>
  );
}
