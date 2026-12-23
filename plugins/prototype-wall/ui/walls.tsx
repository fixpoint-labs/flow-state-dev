/** What the page and the sheet both draw: the form for a brief, the first screen with its sample, and one screen's wall. */
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { type Held, useKept } from "./api";
import { Decision } from "./decision";
import { BUILDERS, builderOf, type Idea, LONGEST, MOST, needsFrom, place, type Size, standing, versionsOf } from "./rules";
import { newId } from "./shared/page";
import { Announce, Button, Problem, TooLong } from "./shared/parts";
import type { Drafts } from "./viewer";
import { Notice, TakenDown, Ticked, WallGrid } from "./wall";
import "./prototype-wall.css";

/** Before there is a brief: the form for one, and `sample`, a wall that works. */
export function First({ held, onStarted, sample }: { held: Held; onStarted: (id: string) => void; sample: ReactNode }) {
  const [hidden, setHidden] = useKept("prototype-wall.sample", "shown");
  return (
    <>
      <header className="pw-intro">
        <h2>Settle a screen before anyone builds it</h2>
        <p>Three teammates each build a working version of your brief, with a different approach. Try them, check them against the brief, and hand over the one you choose.</p>
      </header>
      <NewIdea held={held} onStarted={onStarted} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {hidden === "shown" ? (
        <>
          <p className="pw-sample">
            <span>
              <strong>Sample.</strong> Made-up data, and every version works. Open one to try it.
            </span>
            <Button look="quiet" onClick={() => setHidden("hidden")}>
              Remove sample
            </Button>
          </p>
          {sample}
        </>
      ) : (
        <Button look="quiet" className="pw-show" onClick={() => setHidden("shown")}>
          Show the sample
        </Button>
      )}
    </>
  );
}

/** The form for a brief. */
export function NewIdea({ held, onStarted, focused = false }: { held: Held; onStarted: (id: string) => void; focused?: boolean }) {
  // Kept in the browser: a reload closes the sheet.
  const [text, setText] = useKept("prototype-wall.draft");
  const [needs, setNeeds] = useKept("prototype-wall.draft.needs");
  const [details, setDetails] = useKept("prototype-wall.draft.details");
  const [size, setSize] = useKept("prototype-wall.draft.size", "desktop");
  const field = useRef<HTMLInputElement>(null);
  const start = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return field.current?.focus();
    const idea: Idea = { id: newId("i"), text, needs: needsFrom(needs), details, size: size as Size, writer: "" };
    const built = held.build(idea, BUILDERS.map((one) => ({ by: one.id, ask: "", from: [] })));
    if (built === undefined) return;
    void built.held.then((stored) => {
      if (stored) for (const clear of [setText, setNeeds, setDetails]) clear("");
    });
    onStarted(idea.id);
  };
  return (
    <form className="pw-new" onSubmit={start}>
      <label className="pw-wide">
        What screen do you need?
        <input ref={field} className="pw-field" autoFocus={focused} autoComplete="off" placeholder="A page where a manager approves expenses" value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <label>
        What must it do?
        <textarea className="pw-field" rows={4} placeholder={`One per line, up to ${MOST.needs}. You check every version against these.`} value={needs} onChange={(event) => setNeeds(event.target.value)} />
      </label>
      <label>
        Anything else?
        <textarea className="pw-field" rows={4} placeholder="Who uses it, the look to match, your real field names" value={details} onChange={(event) => setDetails(event.target.value)} />
      </label>
      <TooLong what="The screen" text={text} most={LONGEST.idea} />
      <TooLong what="Anything else" text={details} most={LONGEST.details} />
      <fieldset>
        <legend className="pw-hidden">What is it used on?</legend>
        {(["desktop", "phone"] as const).map((one) => (
          <label key={one}>
            <input type="radio" name="pw-size" checked={size === one} onChange={() => setSize(one)} />
            {one === "desktop" ? "Desktop" : "Phone"}
          </label>
        ))}
      </fieldset>
      <Button type="submit" look="primary">
        Build three versions
      </Button>
    </form>
  );
}

/** What every version answers. */
const Brief = ({ idea }: { idea: Idea }) => (
  <div className="pw-brief">
    {idea.needs.length === 0 ? null : (
      <ul aria-label="What it must do">
        {idea.needs.map((need, at) => (
          <li key={need + at}>{need}</li>
        ))}
      </ul>
    )}
    {idea.details === "" ? null : <p>{idea.details}</p>}
    {idea.writer === "" ? null : <p className="pw-quiet">{builderOf(idea.writer).name} wrote this brief from your conversation.</p>}
  </div>
);

export interface OneWallProps {
  readonly held: Held;
  readonly idea: Idea;
  readonly onNew?: () => void;
  /** Show these versions large. */
  readonly onShow: (ids: readonly string[]) => void;
  readonly drafts: Drafts;
}
/** One screen's brief, its decision and all its versions. */
export function OneWall({ held, idea, onNew, onShow, drafts }: OneWallProps) {
  const versions = versionsOf(held.wall, idea.id);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const ready = standing(versions).filter((one) => one.state === "ready");
  const now = ticked.filter((id) => ready.some((one) => one.id === id));
  const chosen = ready.find((one) => one.picked);
  const first = ready.filter((one) => one.from.length === 0).slice(0, 3);
  // A version that leaves a gap offers its own way back there.
  const gap = versions.some((one) => one.down && held.undo?.edits.some((edit) => edit.do === "down" && edit.id === one.id) && place(versions).some((spot) => spot.version.id === one.id));
  return (
    <div className="pw-one">
      <header className="pw-head">
        <h2>{idea.text}</h2>
        {first.length < 2 ? null : (
          <Button onClick={() => onShow(first.map((one) => one.id))}>
            Compare {first.map((one) => one.number).join(", ")}
          </Button>
        )}
        {onNew === undefined ? null : (
          <Button look="quiet" onClick={onNew}>
            New screen
          </Button>
        )}
        {held.sample ? null : <Delete held={held} idea={idea} />}
      </header>
      <div className="pw-about">
        <Brief idea={idea} />
        {chosen === undefined ? null : <Decision key={chosen.id} held={held} idea={idea} version={chosen} />}
      </div>
      <div className="pw-main">
      {held.undo === undefined || gap ? null : <Notice act={<Button onClick={held.takeBack}>Undo</Button>}>{held.undo.said}</Notice>}
      <Announce>{held.undo?.said ?? ""}</Announce>
      {standing(versions).length === 0 ? <Notice>Every version was taken down. Delete the screen, or start a new one.</Notice> : null}
      <WallGrid
        held={held}
        idea={idea}
        versions={versions}
        ticked={now}
        onTick={(id) => setTicked(now.includes(id) ? now.filter((one) => one !== id) : [...now, id])}
        onOpen={(id, ask) => {
          if (ask !== undefined) drafts.set([id], ask);
          onShow([id]);
        }}
      />
      <TakenDown held={held} versions={versions} />
      <Ticked ids={now} onCompare={() => onShow(now)} onClear={() => setTicked([])} />
      </div>
    </div>
  );
}

function Delete({ held, idea }: { held: Held; idea: Idea }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <span role="group" aria-label="Delete this screen and its versions?">
      <Button look="danger" autoFocus onClick={() => void held.edit([{ do: "remove", idea: idea.id }])}>
        Delete all its versions
      </Button>
      <Button look="quiet" onClick={() => setSure(false)}>
        Keep it
      </Button>
    </span>
  ) : (
    <Button look="quiet" onClick={() => setSure(true)}>
      Delete screen
    </Button>
  );
}
