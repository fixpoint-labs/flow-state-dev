/** One version large, or two or three side by side, over the whole window: use them, pick one, change one, mix two. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { fixFor, type Held, takeDown, type Trouble, troubleIn, useCode } from "./api";
import { type BuilderId, BUILDERS, builderOf, called, type Idea, lineage, LONGEST, type Version, versionsOf } from "./rules";
import { Button, FullWindow, Problem } from "./shared/parts";
import { Stage } from "./stage";
import { By, Notice } from "./wall";

export interface ViewerProps {
  readonly held: Held;
  /** One to three versions of one idea. */
  readonly open: readonly string[];
  /** Show these instead. None closes it. */
  readonly onOpen: (ids: readonly string[]) => void;
  /** The changes half written. The owner keeps them, so closing the window loses nothing. */
  readonly drafts: Drafts;
  /** New versions are being built. */
  readonly onBuilt: (ids: readonly string[]) => void;
}

/** What is typed about each version, or each pair of them. */
export interface Drafts {
  readonly of: (ids: readonly string[]) => string;
  readonly set: (ids: readonly string[], words: string) => void;
}

export function useDrafts(): Drafts {
  const [words, setWords] = useState<Readonly<Record<string, string>>>({});
  return { of: (ids) => words[ids.join()] ?? "", set: (ids, text) => setWords((now) => ({ ...now, [ids.join()]: text })) };
}

export function Viewer({ held, open, onOpen, drafts, onBuilt }: ViewerProps) {
  const shown = open.map((id) => held.wall.versions.find((one) => one.id === id && !one.down && one.state === "ready")).filter((one) => one !== undefined);
  const [front, setFront] = useState(0);
  const idea = held.wall.ideas.find((one) => one.id === shown[0]?.idea);
  const nothing = shown.length === 0 || idea === undefined;
  // Another window took it down.
  useEffect(() => {
    if (nothing) onOpen([]);
  }, [nothing, onOpen]);
  if (nothing) return null;
  const at = Math.min(front, shown.length - 1);
  return (
    <FullWindow title={idea.text} onClose={() => onOpen([])}>
      <div className="pw-viewer" data-count={shown.length}>
        {shown.length === 1 ? null : (
          <div className="pw-flip" role="group" aria-label="Show one">
            {shown.map((one, index) => (
              <Button key={one.id} aria-pressed={index === at} onClick={() => setFront(index)}>
                {called(one)}
              </Button>
            ))}
          </div>
        )}
        <div className="pw-row">
          {shown.map((one, index) => (
            <Large key={one.id} held={held} version={one} front={index === at} onRemove={shown.length > 1 ? () => onOpen(open.filter((id) => id !== one.id)) : undefined} onEscape={() => onOpen([])} onFix={(trouble) => drafts.set([one.id], fixFor(trouble))} />
          ))}
        </div>
        <aside className="pw-side">
          {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
          {shown.length === 1 ? <Line held={held} version={shown[0]!} onOpen={onOpen} /> : null}
          {held.sample ? (
            <Notice>This is the sample. On your own idea, you ask for a change or a mix here.</Notice>
          ) : shown.length > 2 ? (
            <Notice>To mix, keep two: press Leave out on the third.</Notice>
          ) : (
            <Change key={open.join()} held={held} idea={idea} from={shown} drafts={drafts} onBuilt={onBuilt} />
          )}
          {shown.length === 1 ? <More held={held} version={shown[0]!} /> : null}
        </aside>
      </div>
    </FullWindow>
  );
}

function Large({ held, version, front, onRemove, onEscape, onFix }: { held: Held; version: Version; front: boolean; onRemove?: () => void; onEscape: () => void; onFix: (trouble: Trouble) => void }) {
  const [trouble, setTrouble] = useState<Trouble>();
  return (
    <section className="pw-large" data-front={front || undefined} data-picked={version.picked || undefined} aria-label={`Version ${called(version)}`}>
      <div className="pw-paper">
        <Stage id={version.id} label={`${called(version)}, by ${builderOf(version.by).name}`} tabbable onTrouble={setTrouble} onEscape={onEscape} />
      </div>
      <div className="pw-words">
        <h3>
          <span className="pw-number">{version.number}</span> {version.title}
        </h3>
        <By version={version} />
        <p>{version.note}</p>
        {trouble === undefined ? null : (
          <p className="pw-broken">
            {troubleIn(trouble)}{" "}
            {held.sample || onRemove !== undefined ? null : (
              <button type="button" onClick={() => onFix(trouble)}>
                Ask for a fix
              </button>
            )}
          </p>
        )}
        <div className="pw-card-acts">
          <Button aria-pressed={version.picked} onClick={() => void held.edit([{ do: "pick", id: version.id, on: !version.picked }])}>
            {version.picked ? "Your pick" : "Pick this one"}
          </Button>
          {onRemove === undefined ? null : (
            <Button look="quiet" onClick={onRemove} aria-label={`Leave out ${called(version)}`}>
              Leave out
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** How this version came to be, one step per change, and what was made from it. */
function Line({ held, version, onOpen }: { held: Held; version: Version; onOpen: ViewerProps["onOpen"] }) {
  const versions = versionsOf(held.wall, version.idea);
  const path = lineage(versions, version.id);
  const next = versions.filter((one) => one.from.includes(version.id) && !one.down && one.state === "ready");
  if (path.length === 1 && next.length === 0) return null;
  const step = (one: Version) => (one.id === version.id || one.down || one.state !== "ready" ? <strong>{called(one)}</strong> : (
    <button type="button" className="pw-link" onClick={() => onOpen([one.id])}>
      {called(one)}
    </button>
  ));
  return (
    <section className="pw-story">
      <h3>How it got here</h3>
      <ol>
        {path.map((one) => (
          <li key={one.id} aria-current={one.id === version.id || undefined}>
            {one.ask === "" ? null : <span>“{one.ask}”</span>}
            {step(one)}
            {one.from.length < 2 ? null : <span>mixed with {called(versions.find((other) => other.id === one.from[1])!)}</span>}
          </li>
        ))}
        {next.map((one) => (
          <li key={one.id} className="pw-next">
            <span>“{one.ask}”</span>
            {step(one)}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Ask for the next version: a change to one, or a mix of two. */
function Change({ held, idea, from, drafts, onBuilt }: { held: Held; idea: Idea; from: readonly Version[] } & Pick<ViewerProps, "drafts" | "onBuilt">) {
  const [by, setBy] = useState<BuilderId>(from[0]!.by);
  const field = useId();
  const ids = from.map((one) => one.id);
  const draft = drafts.of(ids);
  const mix = from.length === 2;
  const words = useRef<HTMLTextAreaElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === "") return words.current?.focus();
    const built = held.build(idea, [{ by, ask: draft, from: ids }]);
    if (built === undefined) return;
    drafts.set(ids, "");
    void built.held.then((stored) => stored || drafts.set(ids, draft));
    onBuilt(built.ids);
  };
  return (
    <form className="pw-change" onSubmit={submit}>
      <label htmlFor={field}>{mix ? "What should the mix take from each?" : "What should change?"}</label>
      <textarea ref={words} id={field} className="pw-field" rows={3} maxLength={LONGEST.ask} value={draft} onChange={(event) => drafts.set(ids, event.target.value)} placeholder={mix ? `The look of ${from[0]!.number} with the controls of ${from[1]!.number}` : "Make the main number bigger"} />
      <fieldset>
        <legend>Who builds it?</legend>
        {BUILDERS.map((one) => (
          <label key={one.id} data-on={by === one.id || undefined}>
            <input type="radio" name={field} checked={by === one.id} onChange={() => setBy(one.id)} />
            <span className="pw-by" data-by={one.id}>
              {one.name}
            </span>
            <small>{one.taste}</small>
          </label>
        ))}
      </fieldset>
      <Button type="submit" look="primary">
        {mix ? "Mix them" : "Make a new version"}
      </Button>
      <p className="pw-quiet">{mix ? "Both stay on the wall." : `Version ${from[0]!.number} stays as it is.`}</p>
    </form>
  );
}

function More({ held, version }: { held: Held; version: Version }) {
  const { html } = useCode(version.id);
  const [copied, setCopied] = useState<"yes" | "no">();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(html!);
      setCopied("yes");
    } catch {
      setCopied("no"); // No clipboard over plain HTTP, or the browser refused.
    }
  };
  return (
    <div className="pw-more">
      <Button look="quiet" disabled={html === undefined} onClick={() => void copy()}>
        {copied === "yes" ? "Code copied" : "Copy code"}
      </Button>
      <Button look="quiet" onClick={() => takeDown(held, version)}>
        Take down
      </Button>
      {copied !== "no" ? null : (
        <label className="pw-code">
          This browser didn’t allow copying. Select the code here:
          <textarea className="pw-field" readOnly rows={4} value={html} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </div>
  );
}
