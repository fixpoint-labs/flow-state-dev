/** One version large, or two or three side by side, over the whole window: use them, check them against the brief, choose one, change one, mix two. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { Button, FullWindow, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { fixFor, type Held, takeDown, type Trouble, troubleIn, useCode, useCopy, worse } from "./api";
import { ByHand, Checks, Decision } from "./decision";
import { type BuilderId, BUILDERS, builderOf, called, type Idea, lineage, LONGEST, missing, type Version, versionsOf } from "./rules";
import { TooLong } from "./too-long";
import { Stage } from "./stage";
import { By, Notice } from "./wall";

/** One to three versions, over the whole window. */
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
  /** Show the same over the whole window. None when it is. */
  readonly onFull?: () => void;
}

/** What is typed about each version, or each pair of them. */
export interface Drafts {
  readonly of: (ids: readonly string[]) => string;
  readonly set: (ids: readonly string[], words: string) => void;
}

/** Kept in the browser, so a reload or another screen loses nothing. */
export function useDrafts(): Drafts {
  const [words, setWords] = useState<Readonly<Record<string, string>>>({});
  const key = (ids: readonly string[]) => `prototype-wall.change.${ids.join()}`;
  return {
    of: (ids) => words[ids.join()] ?? localStorage.getItem(key(ids)) ?? "",
    set: (ids, text) => {
      if (text === "") localStorage.removeItem(key(ids));
      else localStorage.setItem(key(ids), text);
      setWords((now) => ({ ...now, [ids.join()]: text }));
    },
  };
}

const finished = (held: Held, open: readonly string[]) => open.map((id) => held.wall.versions.find((one) => one.id === id && !one.down && one.state === "ready")).filter((one) => one !== undefined);

export function Viewer(props: ViewerProps) {
  const { held, open, onOpen } = props;
  const idea = held.wall.ideas.find((one) => one.id === finished(held, open)[0]?.idea);
  // Another window took it down, so there is nothing left to show.
  useEffect(() => {
    if (idea === undefined) onOpen([]);
  }, [idea, onOpen]);
  if (idea === undefined) return null;
  return (
    <FullWindow icon={<PluginIcon size={24} />} className="pw-root" title={idea.text} onClose={() => onOpen([])}>
      <Large {...props} idea={idea} />
    </FullWindow>
  );
}

/** The versions and what to do with them, in whatever space there is. */
export function Large({ held, idea, open, onOpen, drafts, onBuilt, onFull }: ViewerProps & { idea: Idea }) {
  const shown = finished(held, open);
  // The one shown alone. None: side by side, where there is space for it.
  const [front, setFront] = useState<string>();
  // The errors the versions shown here hit, for whoever builds the next one from them.
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  if (shown.length === 0) return <Notice act={<Button onClick={() => onOpen([])}>See the others</Button>}>This version isn’t ready, or was taken down.</Notice>;
  const alone = shown.find((one) => one.id === front);
  return (
    <div className="pw-viewer" data-count={shown.length} data-size={idea.size} data-alone={alone !== undefined || undefined}>
      {shown.length === 1 ? null : (
        <div className="pw-flip" role="group" aria-label="Show one">
          <Button className="pw-all" aria-pressed={alone === undefined} onClick={() => setFront(undefined)}>
            Side by side
          </Button>
          {shown.map((one) => (
            <Button key={one.id} data-front={one === (alone ?? shown[0]) || undefined} aria-pressed={one === alone} onClick={() => setFront(one.id)}>
              {called(one)}
            </Button>
          ))}
        </div>
      )}
      <div className="pw-row">
        {shown.map((one) => (
          <One key={one.id} held={held} idea={idea} version={one} front={one === (alone ?? shown[0])} onRemove={shown.length > 1 ? () => onOpen(open.filter((id) => id !== one.id)) : undefined} onEscape={() => onOpen([])} onFix={(trouble) => drafts.set([one.id], fixFor(trouble))} onError={(text) => setErrors((now) => ({ ...now, [one.id]: text }))} onFull={onFull} />
        ))}
      </div>
      <aside className="pw-side">
        {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
        {shown.length === 1 && shown[0]!.picked ? <Decision key={`decision ${shown[0]!.id}`} held={held} idea={idea} version={shown[0]!} /> : null}
        {shown.length === 1 ? <Checks held={held} idea={idea} version={shown[0]!} /> : null}
        {shown.length === 1 ? <Line held={held} version={shown[0]!} onOpen={onOpen} /> : null}
        {held.sample ? (
          <Notice>This is the sample. On your own screen, you ask for a change or a mix here.</Notice>
        ) : shown.length > 2 ? (
          <Notice>To mix, keep two: press Leave out on the third.</Notice>
        ) : (
          <Change key={open.join()} held={held} idea={idea} from={shown} error={shown.map((one) => errors[one.id]).filter((one) => one !== undefined).join(" / ")} drafts={drafts} onBuilt={onBuilt} />
        )}
        {shown.length === 1 ? <More held={held} version={shown[0]!} onGone={() => onOpen([])} /> : null}
      </aside>
    </div>
  );
}

function One({ held, idea, version, front, onRemove, onEscape, onFix, onError, onFull }: { held: Held; idea: Idea; version: Version; front: boolean; onRemove?: () => void; onEscape: () => void; onFix: (trouble: Trouble) => void; onError: (text: string) => void; onFull?: () => void }) {
  const [trouble, setTrouble] = useState<Trouble>();
  return (
    <section className="pw-large" data-front={front || undefined} data-picked={version.picked || undefined} aria-label={`Version ${called(version)}`}>
      <div className="pw-paper">
        <Stage id={version.id} take={version.take} stuck={version.broke !== ""} size={idea.size} label={`${called(version)}, by ${builderOf(version.by).name}`} tabbable onTrouble={(next) => {
            setTrouble((now) => worse(now, next));
            if ("error" in next) onError(next.error);
          }} onEscape={onEscape} />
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
          {version.picked ? <span className="pw-picked">Chosen</span> : null}
          <Button look={version.picked ? "quiet" : undefined} onClick={() => void held.edit([{ do: "pick", id: version.id, on: !version.picked, reason: version.reason }])}>
            {version.picked ? "Undo this choice" : "Choose this one"}
          </Button>
          {onFull === undefined ? null : (
            <Button look="quiet" onClick={onFull}>
              Full window
            </Button>
          )}
          {onRemove === undefined ? null : (
            <Button look="quiet" onClick={onRemove} aria-label={`Leave out ${called(version)}`}>
              Leave out
            </Button>
          )}
        </div>
      </div>
      {onRemove === undefined ? null : <Checks held={held} idea={idea} version={version} />}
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
function Change({ held, idea, from, error, drafts, onBuilt }: { held: Held; idea: Idea; from: readonly Version[]; error: string } & Pick<ViewerProps, "drafts" | "onBuilt">) {
  const [by, setBy] = useState<BuilderId>(from[0]!.by);
  const field = useId();
  const ids = from.map((one) => one.id);
  const draft = drafts.of(ids);
  const mix = from.length === 2;
  const words = useRef<HTMLTextAreaElement>(null);
  const lacks = mix ? [] : missing(idea, from[0]!);
  const add = () => {
    drafts.set(ids, `${draft.trim() === "" ? "" : `${draft.trim()} `}Add what is missing: ${lacks.join("; ")}.`);
    words.current?.focus();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === "") return words.current?.focus();
    const built = held.build(idea, [{ by, ask: draft, from: ids, error }]);
    if (built === undefined) return;
    drafts.set(ids, "");
    void built.held.then((stored) => stored || drafts.set(ids, draft));
    onBuilt(built.ids);
  };
  return (
    <form className="pw-change" onSubmit={submit}>
      <label htmlFor={field}>{mix ? "What should the mix take from each?" : "What should change?"}</label>
      <textarea ref={words} id={field} className="wsp-field" rows={3} value={draft} onChange={(event) => drafts.set(ids, event.target.value)} placeholder={mix ? `The layout of ${from[0]!.number} with the filters of ${from[1]!.number}` : "Show the total for the whole team at the top"} />
      <TooLong text={draft} most={LONGEST.ask} />
      {lacks.length === 0 || draft.includes("Add what is missing") ? null : (
        <button type="button" className="pw-link" onClick={add}>
          Ask for what is missing ({lacks.length})
        </button>
      )}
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

function More({ held, version, onGone }: { held: Held; version: Version; onGone: () => void }) {
  const { html } = useCode(version.id, version.take);
  const { said, copy } = useCopy(html ?? "");
  return (
    <div className="pw-more">
      <Button look="quiet" disabled={html === undefined} onClick={() => void copy()}>
        {said === "yes" ? "Code copied" : "Copy code"}
      </Button>
      <Button
        look="quiet"
        onClick={() => {
          takeDown(held, version);
          onGone();
        }}
      >
        Take down
      </Button>
      {said === "no" ? <ByHand text={html!} what="code" /> : null}
    </div>
  );
}
