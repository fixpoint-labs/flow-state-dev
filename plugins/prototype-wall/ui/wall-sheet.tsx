/** The Prototype Wall (`teammates.sheets`): an idea to type and a sample to try, then the walls. */
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { type Held, KnownCode, useKept, useSampleWall, useStoredWall } from "./api";
import { BUILDERS, type Idea, LONGEST, place, standing, versionsOf } from "./rules";
import { SAMPLE, SAMPLE_CODE } from "./sample";
import { newId, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { useDrafts, Viewer } from "./viewer";
import { Notice, TakenDown, Ticked, WallGrid } from "./wall";
import "./prototype-wall.css";

export default function WallSheet() {
  const held = useStoredWall();
  const { ideas } = held.wall;
  const [chosen, setChosen] = useKept("prototype-wall.idea");
  const [adding, setAdding] = useState(false);
  const idea = ideas.find((one) => one.id === chosen) ?? ideas.at(-1);
  const started = (id: string) => {
    setChosen(id);
    setAdding(false);
  };
  return (
    <div className="pw-root" ref={useStartAtTop()}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn’t answering." : "The wall didn’t load."}</Problem>}
      {!held.loaded ? (
        held.failed === undefined ? <Loading label="Loading the wall" /> : null
      ) : idea === undefined ? (
        <First held={held} onStarted={started} />
      ) : (
        <>
          {ideas.length === 1 && !adding ? null : (
            <nav className="pw-ideas" aria-label="Ideas">
              {ideas.map((one) => (
                <Button key={one.id} aria-pressed={one.id === idea.id && !adding} onClick={() => started(one.id)} title={one.text}>
                  <span>{one.text}</span>
                </Button>
              ))}
              <Button look="quiet" aria-pressed={adding} onClick={() => setAdding(true)}>
                New idea
              </Button>
            </nav>
          )}
          {adding ? <NewIdea held={held} onStarted={started} focused /> : null}
          {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
          {adding ? null : <OneWall key={idea.id} held={held} idea={idea} onNew={ideas.length > 1 ? undefined : () => setAdding(true)} />}
        </>
      )}
    </div>
  );
}

/** Before there is an idea: the field for one, and a sample that works. */
function First({ held, onStarted }: { held: Held; onStarted: (id: string) => void }) {
  const sample = useSampleWall(SAMPLE);
  const [hidden, setHidden] = useKept("prototype-wall.sample", "shown");
  const shown = hidden === "shown";
  return (
    <>
      <h2 className="pw-title">Say an idea. Three teammates each build it their way.</h2>
      <NewIdea held={held} onStarted={onStarted} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {shown ? (
        <KnownCode.Provider value={SAMPLE_CODE}>
          <p className="pw-sample">
            <span>
              <strong>Sample: a tea timer.</strong> Press one to try it. Time runs 20 times faster here.
            </span>
            <Button look="quiet" onClick={() => setHidden("hidden")}>
              Remove sample
            </Button>
          </p>
          <OneWall held={sample} idea={SAMPLE.ideas[0]!} />
        </KnownCode.Provider>
      ) : (
        <Button look="quiet" className="pw-show" onClick={() => setHidden("shown")}>
          Show me the sample
        </Button>
      )}
    </>
  );
}

function NewIdea({ held, onStarted, focused = false }: { held: Held; onStarted: (id: string) => void; focused?: boolean }) {
  // Kept in the browser: a reload closes the sheet.
  const [text, setText] = useKept("prototype-wall.draft");
  const field = useRef<HTMLInputElement>(null);
  const start = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return field.current?.focus();
    const idea = { id: newId("i"), text };
    const built = held.build(idea, BUILDERS.map((one) => ({ by: one.id, ask: "", from: [] })));
    if (built === undefined) return;
    void built.held.then((stored) => stored && setText(""));
    onStarted(idea.id);
  };
  return (
    <form className="pw-new" onSubmit={start}>
      <label htmlFor="pw-idea">What do you want to see?</label>
      <input ref={field} id="pw-idea" className="pw-field" autoFocus={focused} autoComplete="off" placeholder="A tip calculator for a big table" maxLength={LONGEST.idea} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look="primary">
        Show me three versions
      </Button>
    </form>
  );
}

function OneWall({ held, idea, onNew }: { held: Held; idea: Idea; onNew?: () => void }) {
  const versions = versionsOf(held.wall, idea.id);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [open, setOpen] = useState<readonly string[]>([]);
  const drafts = useDrafts();
  const root = useRef<HTMLDivElement>(null);
  const ready = standing(versions).filter((one) => one.state === "ready");
  const now = ticked.filter((id) => ready.some((one) => one.id === id));
  const show = useCallback((ids: readonly string[]) => setOpen(ids), []);
  const [fresh, setFresh] = useState<string>();
  // The new version is where the eye goes next.
  useEffect(() => {
    if (fresh === undefined) return;
    root.current?.querySelector(`[data-version="${fresh}"]`)?.scrollIntoView?.({ block: "center" });
    setFresh(undefined);
  }, [fresh]);
  const first = ready.filter((one) => one.from.length === 0).slice(0, 3);
  // A version that leaves a gap offers its own way back there.
  const gap = versions.some((one) => one.down && held.undo?.edits.some((edit) => edit.do === "down" && edit.id === one.id) && place(versions).some((spot) => spot.version.id === one.id));
  return (
    <div ref={root} className="pw-one">
      <header className="pw-head">
        {held.sample ? null : <h2>{idea.text}</h2>}
        {first.length < 2 ? null : (
          <Button look={held.sample ? "quiet" : undefined} onClick={() => setOpen(first.map((one) => one.id))}>
            Compare {first.map((one) => one.number).join(", ")}
          </Button>
        )}
        {onNew === undefined ? null : (
          <Button look="quiet" onClick={onNew}>
            New idea
          </Button>
        )}
        {held.sample ? null : <Delete held={held} idea={idea} />}
      </header>
      {held.undo === undefined || gap ? null : <Notice act={<Button onClick={held.takeBack}>Undo</Button>}>{held.undo.said}</Notice>}
      <Announce>{held.undo?.said ?? ""}</Announce>
      {standing(versions).length === 0 ? <Notice>Nothing hangs here. Delete the idea, or start a new one.</Notice> : null}
      <WallGrid
        held={held}
        versions={versions}
        ticked={now}
        onTick={(id) => setTicked(now.includes(id) ? now.filter((one) => one !== id) : [...now, id])}
        onOpen={(id, ask) => {
          if (ask !== undefined) drafts.set([id], ask);
          setOpen([id]);
        }}
      />
      <TakenDown held={held} versions={versions} />
      <Ticked ids={now} onCompare={() => setOpen(now)} onClear={() => setTicked([])} />
      {open.length === 0 ? null : (
        <Viewer
          held={held}
          open={open}
          onOpen={show}
          drafts={drafts}
          onBuilt={(ids) => {
            setOpen([]);
            setTicked([]);
            setFresh(ids[0]);
          }}
        />
      )}
    </div>
  );
}

function Delete({ held, idea }: { held: Held; idea: Idea }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <span role="group" aria-label="Delete this idea and its versions?">
      <Button look="danger" autoFocus onClick={() => void held.edit([{ do: "remove", idea: idea.id }])}>
        Delete all its versions
      </Button>
      <Button look="quiet" onClick={() => setSure(false)}>
        Keep it
      </Button>
    </span>
  ) : (
    <Button look="quiet" onClick={() => setSure(true)}>
      Delete idea
    </Button>
  );
}
