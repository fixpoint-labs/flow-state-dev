/** Everything kept, newest change first, and the ways to add to it. */
import { useId, useRef, useState } from "react";
import { useAct, useMaker, useNames } from "./api";
import { MakerForm, Progress } from "./maker";
import { exactly, Sign, when } from "./bits";
import { useKinds } from "./kinds";
import { kindOf, LIMITS, titleOf, type Listed } from "./rules";
import { errorText } from "./shared/page";
import { Button, Problem, SampleNote, Welcome } from "./shared/parts";

/** With this many, a list needs a search. */
const MANY = 6;

export function ListView({ artifacts, onOpen, onChanged, onSample }: { artifacts: readonly Listed[]; onOpen: (id: string) => void; onChanged: () => void; onSample: (action: "loadSample" | "clearSample") => void }) {
  const kinds = useKinds();
  const names = useNames();
  const { order, send, forget } = useMaker("");
  const [adding, setAdding] = useState<"ask" | "file">();
  const [draft, setDraft] = useState("");
  const [as, setAs] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState("");

  const sample = artifacts.some((one) => one.sample);
  const there = kinds.filter((kind) => artifacts.some((one) => one.kind === kind.id));
  const shown = artifacts.filter((one) => (only === "" || one.kind === only) && one.title.toLowerCase().includes(search.trim().toLowerCase()));
  // What the last ask made: the newest thing from the conversation it was put in.
  const made = order?.state === "done" ? artifacts.find((one) => one.session === order.sessionId) : undefined;

  const forms = (
    <>
      {order === undefined ? null : (
        <Progress
          order={order}
          onForget={forget}
          onAgain={(text) => {
            setDraft(text);
            setAdding("ask");
          }}
        >
          {made === undefined ? null : (
            <Button
              look="primary"
              onClick={() => {
                forget();
                onOpen(made.id);
              }}
            >
              Open
            </Button>
          )}
        </Progress>
      )}
      {adding === "ask" ? (
        <div className="af-panel">
          <MakerForm
            label="What do you need?"
            hint="A one-page brief for the spring launch, from the notes in this folder"
            button="Ask Maker"
            text={draft}
            onText={setDraft}
            autoFocus
            busy={order?.state === "working"}
            onSend={async (text) => {
              const kind = kinds.find((one) => one.id === as);
              await send(text, `Make ${kind === undefined ? "this" : `this, as kind ${kind.id},`} and save it as a new artifact:\n\n${text}`);
              setAdding(undefined);
            }}
          >
            <select className="af-select" aria-label="Kind" value={as} onChange={(event) => setAs(event.target.value)}>
              <option value="">Any kind</option>
              {kinds.map((kind) => (
                <option key={kind.id} value={kind.id}>
                  {kind.title}
                </option>
              ))}
            </select>
            <Button look="quiet" onClick={() => setAdding("file")}>
              Add a file instead
            </Button>
            <Button look="quiet" onClick={() => setAdding(undefined)}>
              Cancel
            </Button>
          </MakerForm>
        </div>
      ) : adding === "file" ? (
        <AddFile
          onClose={() => setAdding(undefined)}
          onSaved={(id) => {
            onChanged();
            onOpen(id);
          }}
        />
      ) : null}
    </>
  );

  if (artifacts.length === 0)
    return (
      <>
        {adding !== undefined ? null : (
          <Welcome
            title="Keep what your teammates make"
            actions={
              <>
                <Button look="primary" onClick={() => setAdding("ask")}>
                  Ask for something
                </Button>
                <Button onClick={() => setAdding("file")}>Add a file</Button>
                <Button look="quiet" onClick={() => onSample("loadSample")}>
                  Show me a sample
                </Button>
              </>
            }
          >
            Documents, small apps and drawings, with every version. Save one from any reply, or ask for it here.
          </Welcome>
        )}
        {forms}
      </>
    );

  return (
    <>
      {sample ? <SampleNote onRemove={() => onSample("clearSample")}>Made-up work, to look around in.</SampleNote> : null}
      <div className="af-bar">
        {artifacts.length < MANY ? null : <input type="search" className="af-field af-search" aria-label="Search titles" placeholder="Search titles" value={search} onChange={(event) => setSearch(event.target.value)} />}
        {there.length < 2 ? null : (
          <div className="af-choice" role="group" aria-label="Kind">
            {[{ id: "", plural: "All" }, ...there].map((kind) => (
              <button key={kind.id} type="button" aria-pressed={only === kind.id} onClick={() => setOnly(kind.id)}>
                {kind.plural}
              </button>
            ))}
          </div>
        )}
        {adding !== undefined ? null : (
          <Button look="primary" className="af-new" onClick={() => setAdding("ask")}>
            New
          </Button>
        )}
      </div>
      {forms}
      {shown.length === 0 ? (
        <p className="af-quiet">Nothing here matches.</p>
      ) : (
        <ul className="af-list">
          {shown.map((one) => (
            <li key={one.id}>
              <button type="button" onClick={() => onOpen(one.id)}>
                <Sign kind={one.kind} />
                <span className="af-title">
                  <span>{one.title}</span>
                  <span className="af-quiet">
                    {kinds.find((kind) => kind.id === one.kind)?.title ?? "Unknown kind"} by {names(one.by)}
                  </span>
                </span>
                <span className="af-quiet af-n">{one.n === 1 ? "" : `Version ${one.n}`}</span>
                <time className="af-quiet" dateTime={new Date(one.at).toISOString()} title={exactly(one.at)}>
                  {when(one.at)}
                </time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A file, or pasted text, as a new artifact. */
function AddFile({ onSaved, onClose }: { onSaved: (id: string) => void; onClose: () => void }) {
  const kinds = useKinds();
  const act = useAct();
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("");
  const [file, setFile] = useState("");
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const id = useId();
  const is = kind || kindOf(text, file, kinds);
  const called = title || titleOf(text, is) || file.replace(/\.\w+$/, "");

  const read = async (chosen: File | undefined) => {
    if (chosen === undefined) return;
    setProblem(undefined);
    // Four bytes at most for each character it may hold.
    if (chosen.size > LIMITS.content * 4) return setProblem(`${chosen.name} is too large. A version holds ${LIMITS.content.toLocaleString()} characters.`);
    const content = await chosen.text();
    if (content.includes("\0")) return setProblem(`${chosen.name} isn’t a text file. Markdown, HTML and SVG files work.`);
    setText(content);
    setFile(chosen.name);
    setKind("");
    setTitle("");
  };
  const save = async () => {
    setSaving(true);
    setProblem(undefined);
    try {
      onSaved((await act("save", { title: called, kind: is, content: text, note: "", by: "" })).id!);
    } catch (error) {
      setProblem(errorText(error));
      setSaving(false);
    }
  };
  return (
    <form
      className="af-panel"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void read(event.dataTransfer.files[0]);
      }}
    >
      <label htmlFor={id}>Paste Markdown, HTML or SVG, or choose a file</label>
      <textarea id={id} className="af-field af-code" rows={6} value={text} autoFocus onChange={(event) => setText(event.target.value)} />
      <div className="af-line">
        <input ref={chooser} type="file" hidden accept={`.txt,.markdown,.htm,${kinds.map((one) => `.${one.extension}`).join(",")}`} aria-label="File" onChange={(event) => void read(event.target.files?.[0])} />
        <Button onClick={() => chooser.current!.click()}>Choose a file</Button>
        {text.trim() === "" ? null : (
          <>
            <input className="af-field" aria-label="Title" placeholder="Title" value={title || called} maxLength={LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
            <select className="af-select" aria-label="Kind" value={is} onChange={(event) => setKind(event.target.value)}>
              {kinds.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.title}
                </option>
              ))}
            </select>
          </>
        )}
        <Button type="submit" look="primary" disabled={saving || text.trim() === ""}>
          {saving ? "Saving" : "Save"}
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}
