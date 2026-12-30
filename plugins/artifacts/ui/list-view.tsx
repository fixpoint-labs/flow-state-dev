/** Everything kept as a gallery, newest change first, and the ways to add to it. The names alone are in the list beside the page. */
import { useEffect, useId, useRef, useState } from "react";
import { Button, Problem, SampleNote, Welcome, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { forget, useAct, useMatches, useModels, useNames, useOrders, useSend, useStanding, useTemplates, useWords, type Order } from "./api";
import { MakerForm, Progress, Tasks } from "./maker";
import { exactly, settleOn, useEscape, when } from "./bits";
import { useKinds } from "./kinds";
import { Preview } from "./preview";
import { kindOf, LIMITS, titleOf, type Listed } from "./rules";
import { isSameModel, shortModel, type Template } from "./templates";

/** With this many, a list needs a search. */
const MANY = 6;
/** How the list was left, for coming back to it: what it was narrowed to, and the row that was opened. */
const left: { search: string; only: string; row?: { id: string; at: number } } = { search: "", only: "" };

/** `asking` starts on the form for something new, with the template `from`. Closing that goes back to the list's own address. */
export function ListView({ artifacts, asking = false, from = "", openTask, onOpen, onChanged, onSample }: { artifacts: readonly Listed[]; asking?: boolean; from?: string; openTask: WorkstationLinks["openTask"]; onOpen: (id?: string) => void; onChanged: () => void; onSample: (action: "loadSample" | "clearSample") => void }) {
  const kinds = useKinds();
  const names = useNames();
  const orders = useOrders();
  const send = useSend("");
  /** The conversation of Maker's that the form answers in. */
  const [answering, setAnswering] = useState<string>();
  const [adding, setAdding] = useState<"ask" | "file" | undefined>(asking ? "ask" : undefined);
  const close = () => {
    setAnswering(undefined);
    if (asking) onOpen();
    else setAdding(undefined);
  };
  const [draft, setDraft] = useWords("");
  const [as, setAs] = useState("");
  const { templates = [] } = useTemplates();
  const [chosen, setChosen] = useState(from);
  const template = templates.find((one) => one.id === chosen);
  const [own, setOwn] = useState(false);
  const off = useWhyOff(template);
  const [search, setSearch] = useState(left.search);
  const [picked, setOnly] = useState(left.only);
  const list = useRef<HTMLUListElement>(null);

  const sample = artifacts.some((one) => one.sample);
  const there = kinds.filter((kind) => artifacts.some((one) => one.kind === kind.id));
  // The last of its kind may be gone.
  const only = there.some((kind) => kind.id === picked) ? picked : "";
  const { found, searching, around } = useMatches(artifacts, search);
  const shown = found.filter((one) => only === "" || one.kind === only);
  useEffect(() => {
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
  useEscape(adding === "ask", close);

  const forms = (
    <>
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
            setAdding("ask");
          }}
        />
      ))}
      {adding === "ask" ? (
        <div className="af-panel">
          <MakerForm
            label={answering !== undefined ? "Reply to Maker" : "What do you need?"}
            hint={answering !== undefined ? "Your answer" : "A one-page brief for the spring launch, from the notes in this folder"}
            button={answering !== undefined ? "Send" : "Ask Maker"}
            text={draft}
            onText={setDraft}
            autoFocus
            busy={(answering === undefined && off !== undefined && !own)}
            onSend={async (text) => {
              const kind = kinds.find((one) => one.id === as);
              if (answering !== undefined) await send(text, text, { ran: answering });
              else if (template !== undefined) await send(text, `Make this from template ${template.id} and save it as a new artifact.${own ? " Make it on your own model this time, not the template's." : ""}\n\n${text}`);
              else await send(text, `Make ${kind === undefined ? "this" : `this, as kind ${kind.id},`} and save it as a new artifact:\n\n${text}`);
              close();
            }}
          >
            {answering !== undefined || templates.length === 0 ? null : (
              <select
                className="af-select"
                aria-label="Template"
                value={template?.id ?? ""}
                onChange={(event) => {
                  setChosen(event.target.value);
                  setOwn(false);
                }}
              >
                <option value="">No template</option>
                {templates.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </select>
            )}
            {answering !== undefined || template !== undefined ? null : (
              <select className="af-select" aria-label="Kind" value={as} onChange={(event) => setAs(event.target.value)}>
                <option value="">Any kind</option>
                {kinds.map((kind) => (
                  <option key={kind.id} value={kind.id}>
                    {kind.title}
                  </option>
                ))}
              </select>
            )}
            <Button look="quiet" onClick={() => setAdding("file")}>
              Add a file instead
            </Button>
            <Button look="quiet" onClick={close}>
              Cancel
            </Button>
          </MakerForm>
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
        </div>
      ) : adding === "file" ? (
        <AddFile
          onClose={close}
          onSaved={(id) => {
            onChanged();
            onOpen(id);
          }}
        />
      ) : null}
    </>
  );

  const kept =
    templates.length === 0 ? null : (
      <section aria-labelledby="af-templates">
        <h3 id="af-templates">Templates</h3>
        <ul className="af-gallery">
          {templates.map((one) => (
            <li key={one.id}>
              <Preview kind={one.kind} version={one.key} />
              <button type="button" onClick={() => onOpen(one.id)}>
                <span title={one.name}>{one.name}</span>
                <span className="af-quiet" title={one.use}>
                  {one.use}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  if (artifacts.length === 0)
    return (
      <>
        {adding !== undefined ? null : (
          <Welcome
            icon={<PluginIcon size={64} />}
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
            Documents, small apps, screen designs and drawings, with every version. Save one from any reply, or ask for it here.
          </Welcome>
        )}
        {forms}
        {kept}
      </>
    );

  return (
    <>
      {sample ? <SampleNote onRemove={() => onSample("clearSample")}>Made-up work, to look around in.</SampleNote> : null}
      <div className="af-bar">
        {artifacts.length < MANY ? null : <input type="search" className="wsp-field af-search" data-held={search !== "" || undefined} aria-label="Search" placeholder="Search titles and contents" value={search} onChange={(event) => setSearch(event.target.value)} />}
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
        <p className="af-quiet" role="status">{searching ? "Searching" : "Nothing here matches."}</p>
      ) : (
        <ul ref={list} className="af-gallery">
          {shown.map((one) => (
            <li key={one.id}>
              <Preview kind={one.kind} version={one.key} />
              <button type="button" data-id={one.id} onClick={() => open(one.id)}>
                <span title={one.title}>{one.title}</span>
                <span className="af-quiet">
                  {around(one) ?? `${kinds.find((kind) => kind.id === one.kind)?.title ?? "Unknown kind"} by ${names(one.by)}`}
                  {one.n === 1 ? "" : `, version ${one.n}`}
                </span>
                <time className="af-quiet" dateTime={new Date(one.at).toISOString()} title={exactly(one.at)}>
                  {when(one.at)}
                </time>
              </button>
            </li>
          ))}
        </ul>
      )}
      {kept}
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
