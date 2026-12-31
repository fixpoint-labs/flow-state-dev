/** The page: a box to have something made, what is kept as a gallery, newest change first, and the templates. The names alone are in the list beside the page. */
import { useEffect, useId, useRef, useState } from "react";
import { Button, Problem, SampleNote, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { forget, useAct, useMatches, useModels, useNames, useOrders, useSend, useStanding, useTemplates, useWords, type Order } from "./api";
import { Make, Nothing } from "./make";
import { Progress, Tasks } from "./maker";
import { exactly, settleOn, useEscape, when } from "./bits";
import { useKinds } from "./kinds";
import { Preview } from "./preview";
import { kindOf, LIMITS, titleOf, type Listed } from "./rules";
import { VOICE, VoiceLine } from "./voice-view";
import { isSameModel, shortModel, type Template } from "./templates";

/** With this many, a list needs a search. */
const MANY = 6;
/** The gallery starts with this many, so the templates are in reach. Whole lines at two, three, four and six across. */
const FIRST = 12;
/** How the list was left, for coming back to it: what it was narrowed to, whether all of it was shown, and the row that was opened. */
const left: { search: string; only: string; whole: boolean; row?: { id: string; at: number } } = { search: "", only: "", whole: false };

/** `asking` starts in the box for something new, with the template `from`. Sending that goes back to the list's own address. */
export function ListView({ artifacts, asking = false, from = "", openTask, onOpen, onChanged, onSample }: { artifacts: readonly Listed[]; asking?: boolean; from?: string; openTask: WorkstationLinks["openTask"]; onOpen: (id?: string) => void; onChanged: () => void; onSample: (action: "loadSample" | "clearSample") => void }) {
  const kinds = useKinds();
  const names = useNames();
  const orders = useOrders();
  const send = useSend("");
  /** The conversation of Maker's that the box answers in. */
  const [answering, setAnswering] = useState<string>();
  const [adding, setAdding] = useState(false);
  /** Each new number puts the keyboard in the box. */
  const [start, setStart] = useState(0);
  const [draft, setDraft] = useWords("");
  const [as, setAs] = useState("");
  const { templates = [] } = useTemplates();
  const [chosen, setChosen] = useState(from);
  const template = templates.find((one) => one.id === chosen);
  const [own, setOwn] = useState(false);
  const off = useWhyOff(template);
  const [search, setSearch] = useState(left.search);
  const [picked, setOnly] = useState(left.only);
  const [whole, setWhole] = useState(left.whole);
  const list = useRef<HTMLUListElement>(null);

  const sample = artifacts.some((one) => one.sample);
  const there = kinds.filter((kind) => artifacts.some((one) => one.kind === kind.id));
  // The last of its kind may be gone.
  const only = there.some((kind) => kind.id === picked) ? picked : "";
  const { found, searching, around } = useMatches(artifacts, search);
  const fitting = found.filter((one) => only === "" || one.kind === only);
  const shown = whole || search.trim() !== "" ? fitting : fitting.slice(0, FIRST);
  useEffect(() => {
    left.whole = whole;
    left.search = search;
    left.only = only;
  });
  // Back on the row that was opened, or the one that took its place.
  useEffect(() => {
    const { row } = left;
    if (row === undefined) return;
    const timer = settleOn(() => {
      left.row = undefined;
      const rows = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      return rows.find((one) => one.dataset.id === row.id) ?? rows[Math.min(row.at, rows.length - 1)];
    });
    return () => clearTimeout(timer);
  }, []);
  const open = (id: string) => {
    left.row = { id, at: shown.findIndex((one) => one.id === id) };
    onOpen(id);
  };
  const choose = (next: { kind?: string; template?: string }) => {
    setAnswering(undefined);
    setAs(next.kind ?? "");
    setChosen(next.template ?? "");
    setOwn(false);
    setStart((n) => n + 1);
  };

  return (
    <>
      <Make
        kind={as}
        onKind={(kind) => choose({ kind })}
        template={template}
        answering={answering !== undefined}
        onClear={() => (answering === undefined ? choose({}) : setAnswering(undefined))}
        text={draft}
        onText={setDraft}
        autoFocus={asking}
        start={start}
        busy={answering === undefined && off !== undefined && !own}
        onSend={async (text) => {
          const kind = kinds.find((one) => one.id === as);
          if (answering !== undefined) await send(text, text, { ran: answering });
          else if (template !== undefined) await send(text, `Make this from template ${template.id} and save it as a new artifact.${own ? " Make it on your own model this time, not the template's." : ""}\n\n${text}`);
          else await send(text, `Make ${kind === undefined ? "this" : `this, as kind ${kind.id},`} and save it as a new artifact:\n\n${text}`);
          setAnswering(undefined);
          setAs("");
          setChosen("");
          if (asking) onOpen();
        }}
      >
        {answering !== undefined || template === undefined ? null : off === undefined ? (
          <p className="af-quiet">{template.model === "" ? "Maker makes it on its own model." : `Made with ${shortModel(template.model)}, like the one you saved.`}</p>
        ) : (
          <div className="wsp-note" data-tone={own ? undefined : "problem"} role="status">
            <span>{own ? "Maker will make it on its own model this time." : off}</span>
            <Button aria-pressed={own} onClick={() => setOwn(!own)}>
              Use Maker’s model this time
            </Button>
            <Button onClick={() => onOpen(template.id)}>Choose another model</Button>
          </div>
        )}
      </Make>
      {sample ? <SampleNote onRemove={() => onSample("clearSample")}>Made-up work, to look around in.</SampleNote> : null}
      <Tasks openTask={openTask} />
      {orders.map((order) => (
        <Outcome
          key={order.taskId}
          order={order}
          artifacts={artifacts}
          openTask={openTask}
          onOpen={open}
          onReply={(ran) => {
            forget(order);
            setAnswering(ran);
            setStart((n) => n + 1);
          }}
        />
      ))}
      {adding ? (
        <AddFile
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            onChanged();
            onOpen(id);
          }}
        />
      ) : null}
      {artifacts.length === 0 ? (
        adding ? null : <Nothing onFile={() => setAdding(true)} onSample={() => onSample("loadSample")} />
      ) : (
        <section aria-labelledby="af-recent">
          <div className="af-bar">
            <h3 id="af-recent">Recent</h3>
            {artifacts.length < MANY ? null : <input type="search" className="wsp-field af-search" data-held={search !== "" || undefined} aria-label="Search" placeholder="Search titles and contents" value={search} onChange={(event) => setSearch(event.target.value)} />}
            {there.length < 2 ? null : (
              <div className="af-choice" role="group" aria-label="Show">
                {[{ id: "", plural: "All" }, ...there].map((kind) => (
                  <button key={kind.id} type="button" aria-pressed={only === kind.id} onClick={() => setOnly(kind.id)}>
                    {kind.plural}
                  </button>
                ))}
              </div>
            )}
            {adding ? null : <Button onClick={() => setAdding(true)}>Add a file</Button>}
          </div>
          {shown.length === 0 ? (
            <p className="af-quiet" role="status">{searching ? "Searching" : "Nothing here matches."}</p>
          ) : (
            <ul ref={list} className="af-gallery">
              {shown.map((one) => (
                <li key={one.id}>
                  <Preview kind={one.kind} version={one.key} />
                  <button type="button" data-id={one.id} onClick={() => open(one.id)}>
                    <span title={one.title}>{one.title}</span>
                    <span className="af-quiet" title={`By ${names(one.by)}, version ${one.n}, ${exactly(one.at)}`}>
                      {around(one) ?? (
                        <>
                          {kinds.find((kind) => kind.id === one.kind)?.title ?? "Unknown kind"}, <time dateTime={new Date(one.at).toISOString()}>{when(one.at)}</time>
                        </>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {shown.length === fitting.length ? null : (
            <Button className="af-all" onClick={() => setWhole(true)}>
              Show all {fitting.length}
            </Button>
          )}
        </section>
      )}
      {templates.length === 0 ? null : (
        <section aria-labelledby="af-templates">
          <h3 id="af-templates">Start from a template</h3>
          <ul className="af-templates">
            {templates.map((one) => (
              <li key={one.id} data-on={one === template || undefined}>
                <div>
                  <button type="button" onClick={() => choose({ template: one.id })}>
                    {one.name}
                  </button>
                  <p title={one.use}>{one.use}</p>
                  <Button look="quiet" aria-label={`Edit ${one.name}`} onClick={() => onOpen(one.id)}>
                    Edit
                  </Button>
                </div>
                <Preview kind={one.kind} version={one.key} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {artifacts.length === 0 || sample ? null : <VoiceLine onOpen={() => onOpen(VOICE)} />}
    </>
  );
}

/** What came of something asked for here, once Maker is done: until then it is among Maker's work. */
function Outcome({ order, artifacts, openTask, onOpen, onReply }: { order: Order; artifacts: readonly Listed[]; openTask: WorkstationLinks["openTask"]; onOpen: (id: string) => void; onReply: (ran: string) => void }) {
  const standing = useStanding(order);
  if (standing?.state !== "done") return null;
  const { ran } = standing;
  // The newest thing from the conversation Maker worked in.
  const made = artifacts.find((one) => ran !== undefined && one.sessions.includes(ran));
  return (
    <Progress order={order} standing={standing} saved={made !== undefined} name={made?.title} onOpen={() => openTask(order)}>
      {made !== undefined ? (
        <Button
          look="primary"
          onClick={() => {
            forget(order);
            onOpen(made.id);
          }}
        >
          Open
        </Button>
      ) : ran === undefined ? null : (
        <Button look="primary" onClick={() => onReply(ran)}>
          Reply
        </Button>
      )}
    </Progress>
  );
}

/** Why a template's model can't be used, in words, or nothing. */
function useWhyOff(template: Template | undefined): string | undefined {
  const models = useModels();
  if (template === undefined || template.model === "" || models === undefined) return undefined;
  const found = models.find((one) => isSameModel(one.id, template.model));
  if (found === undefined) return `This template is made with ${shortModel(template.model)}, which isn’t enabled in Settings.`;
  return found.available ? undefined : `This template is made with ${shortModel(template.model)}, which can’t be used now: ${found.reason ?? "it has no key"}.`;
}

/** A file, or pasted text, as a new artifact. */
function AddFile({ onSaved, onClose }: { onSaved: (id: string) => void; onClose: () => void }) {
  const kinds = useKinds();
  const act = useAct();
  const [text, setText] = useState("");
  const [title, setTitle] = useState<string>();
  const [kind, setKind] = useState("");
  const [file, setFile] = useState("");
  const [problem, setProblem] = useState<string>();
  const [saving, setSaving] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const id = useId();
  const is = kind || kindOf(text, file, kinds);
  const found = titleOf(text, is) || file.replace(/\.\w+$/, "");
  useEscape(text.trim() === "", onClose);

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
    setTitle(undefined);
  };
  const save = async () => {
    setSaving(true);
    setProblem(undefined);
    try {
      onSaved((await act("save", { title: title?.trim() || found, kind: is, content: text, note: "", by: "" })).id!);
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
      <textarea id={id} className="wsp-field af-code" rows={6} value={text} autoFocus onChange={(event) => setText(event.target.value)} />
      <div className="af-line">
        <input ref={chooser} type="file" hidden accept={`.txt,.markdown,.htm,${kinds.map((one) => `.${one.extension}`).join(",")}`} aria-label="File" onChange={(event) => void read(event.target.files?.[0])} />
        <Button onClick={() => chooser.current!.click()}>Choose a file</Button>
        {text.trim() === "" ? null : (
          <>
            <input className="wsp-field" aria-label="Title" placeholder="Title" value={title ?? found} maxLength={LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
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
