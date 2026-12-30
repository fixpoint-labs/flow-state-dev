/** What the screen of one artifact is made of besides the artifact: its versions, renaming, and joining it to another. */
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useList } from "./api";
import { exactly, useEscape, when } from "./bits";
import { latest, LIMITS, type Artifact, type Version } from "./rules";

/** Every version with what changed in it, newest first. */
export function History({ artifact, at, names, disabled, onPick }: { artifact: Artifact; at?: number; names: (id: string) => string; disabled: boolean; onPick: (version: Version) => void }) {
  return (
    <section className="af-history">
      <h3>Versions</h3>
      <ol>
        {[...artifact.versions].reverse().map((one) => (
          <li key={one.n}>
            <button type="button" aria-current={one.n === at || undefined} disabled={disabled} onClick={() => onPick(one)}>
              <span>
                Version {one.n}
                <time className="af-quiet" dateTime={new Date(one.at).toISOString()} title={exactly(one.at)}>
                  {when(one.at)}
                </time>
              </span>
              <span className="af-quiet">
                {names(one.by)}
                {one.note === "" ? "" : `: ${one.note}`}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Rename({ title, onSave, onClose }: { title: string; onSave: (title: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(title);
  return (
    <form
      className="af-line"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(text).then((done) => done && onClose());
      }}
    >
      <input className="wsp-field" aria-label="Title" value={text} maxLength={LIMITS.title} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" look="primary" disabled={text.trim() === ""}>
        Save title
      </Button>
      <Button onClick={onClose}>Cancel</Button>
    </form>
  );
}

/** This week's report becomes the next version of last week's. */
export function Join({ artifact, onJoin, onClose }: { artifact: Artifact; onJoin: (into: string) => Promise<boolean>; onClose: () => void }) {
  const others = (useList().artifacts ?? []).filter((one) => one.id !== artifact.id && one.kind === artifact.kind && !one.sample);
  const [into, setInto] = useState("");
  const chosen = others.find((one) => one.id === into);
  const id = useId();
  if (others.length === 0)
    return (
      <div className="wsp-note">
        <span>There is no other artifact of this kind yet.</span>
        <Button autoFocus onClick={onClose}>
          Close
        </Button>
      </div>
    );
  return (
    <form
      className="af-line"
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen !== undefined) void onJoin(chosen.id).then((done) => done && onClose());
      }}
    >
      <label htmlFor={id}>Make this a version of</label>
      <select id={id} className="af-select" value={into} autoFocus onChange={(event) => setInto(event.target.value)}>
        <option value="">Choose an artifact</option>
        {others.map((one) => (
          <option key={one.id} value={one.id}>
            {one.title}
          </option>
        ))}
      </select>
      <Button type="submit" look="primary" disabled={chosen === undefined}>
        Move it
      </Button>
      <Button onClick={onClose}>Cancel</Button>
      {chosen === undefined ? null : (
        <p className="af-quiet" role="status">
          “{artifact.title}” becomes version {chosen.n + latest(artifact).n} of “{chosen.title}” and is no longer listed on its own.
        </p>
      )}
    </form>
  );
}

/**
 * What it holds, over the whole window while `full`. The browser lifts it over the page where it stands, since
 * moving a running app to another place in the page would start it again.
 */
export function Full({ full, title, onExit, children }: { full: boolean; title: string; onExit: () => void; children: ReactNode }) {
  const frame = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = frame.current!;
    if (!full) return;
    dialog.showModal();
    return () => dialog.close();
  }, [full]);
  useEscape(full, onExit);
  return (
    <dialog
      ref={frame}
      className="af-full"
      style={full ? undefined : { display: "contents" }}
      role={full ? "dialog" : "presentation"}
      aria-label={full ? title : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onExit();
      }}
    >
      {full ? (
        <header>
          <h2>{title}</h2>
          <Button onClick={onExit}>Exit full window</Button>
        </header>
      ) : null}
      {children}
    </dialog>
  );
}
