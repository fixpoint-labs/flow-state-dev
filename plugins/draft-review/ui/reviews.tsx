/** Draft Review's screens: the list of reviews, or the one that is open. The page and the sheet both draw this. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Links, type Start, useList, useReview, useRunner, useSample } from "./api";
import { useEscape } from "./keys";
import { ago, count } from "./out";
import { Review } from "./review";
import { type Line, looksOf, MOST } from "./rules";
import { sample } from "./sample";
import { errorText, newId } from "./shared/page";
import { Button, Loading, Problem, Welcome } from "./shared/parts";
import "./draft-review.css";

/** Stands in an address where a review's id would. */
const SAMPLE = "sample";

export function DraftReview({ open, onOpen, links, inSheet }: { open: string | undefined; onOpen: (id?: string) => void; links: Links; inSheet?: boolean }) {
  const back = () => onOpen();
  if (open === undefined) return <Reviews onOpen={onOpen} />;
  if (open === SAMPLE) return <Sample onLeave={back} links={links} inSheet={inSheet} />;
  return <Stored key={open} id={open} onBack={back} links={links} inSheet={inSheet} />;
}

function Sample({ onLeave, links, inSheet }: { onLeave: () => void; links: Links; inSheet?: boolean }) {
  const [first] = useState(sample);
  const held = useSample(first);
  return <Review held={held} onBack={onLeave} onRemoveSample={onLeave} links={links} inSheet={inSheet} />;
}
function Stored({ id, onBack, links, inSheet }: { id: string; onBack: () => void; links: Links; inSheet?: boolean }) {
  const { held, gone, failed, refresh } = useReview(id);
  return (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>{held === undefined ? "This review didn't load." : "This may be out of date. Teammates isn't answering."}</Problem>}
      {gone ? (
        <Welcome title="This review was deleted" actions={<Button look="primary" onClick={onBack}>All reviews</Button>}>
          The reply it came from is still in its conversation.
        </Welcome>
      ) : held === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : (
        <Review held={held} onBack={onBack} links={links} inSheet={inSheet} />
      )}
    </>
  );
}

function State({ line }: { line: Line }) {
  if (line.waiting) return <span className="rv-state">Writing version {line.version + 1}</span>;
  if (line.trouble) return <span className="rv-state" data-look="problem">The last round failed</span>;
  if (line.approved === line.version) return <span className="rv-state" data-look="done">Approved</span>;
  if (looksOf(line) > 0) return <span className="rv-state" data-look="needs">{looksOf(line)} to look at</span>;
  if (line.drafts > 0) return <span className="rv-state">{count(line.drafts, "comment")} not sent</span>;
  return <span className="rv-state">{line.version === 1 ? "Not reviewed yet" : "All looked at"}</span>;
}

function Reviews({ onOpen }: { onOpen: (id: string) => void }) {
  const { reviews, failed, refresh } = useList();
  const run = useRunner();
  const onSample = () => onOpen(SAMPLE);
  const [pasting, setPasting] = useState(false);
  const [asking, setAsking] = useState<string>();
  const [problem, setProblem] = useState<string>();
  // The button that had the keyboard is gone, so it goes to one that is left.
  const list = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<{ on: string }>();
  useEffect(() => {
    if (focus !== undefined) list.current?.querySelector<HTMLElement>(focus.on)?.focus({ preventScroll: true });
  }, [focus]);
  const keep = (id: string) => {
    setAsking(undefined);
    setFocus({ on: `[data-review="${CSS.escape(id)}"] .rv-delete` });
  };
  const remove = async (id: string) => {
    setAsking(undefined);
    const all = [...list.current!.querySelectorAll<HTMLElement>("[data-review]")].map((one) => one.dataset.review!);
    const next = all[all.indexOf(id) + 1] ?? all[all.indexOf(id) - 1];
    setFocus({ on: next === undefined ? ".rv-btn" : `[data-review="${CSS.escape(next)}"] .rv-open` });
    try {
      await run("remove", { id });
      setProblem(undefined);
    } catch (error) {
      setProblem(`It wasn't deleted. ${errorText(error)}`);
    }
    refresh();
  };
  const start = async (from: Start) => {
    const made = await run<{ id?: string; refused?: string }>("open", { id: newId("r"), ...from });
    if (made.id === undefined) throw new Error(made.refused ?? "The review wasn't started.");
    onOpen(made.id);
  };
  if (reviews === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>Your reviews didn't load.</Problem>;
  if (pasting) return <Paste onStart={start} onCancel={() => setPasting(false)} />;
  if (reviews.length === 0)
    return (
      <Welcome
        title="Comment on a draft, get back a version that answers you"
        actions={
          <>
            <Button look="primary" onClick={() => setPasting(true)}>Paste a document</Button>
            <Button look="quiet" onClick={onSample}>Show me a sample</Button>
          </>
        }
      >
        Every change is marked and tied to the comment that asked for it. You can also press Review under any long reply from a teammate.
      </Welcome>
    );
  const sorted = [...reviews].sort((a, b) => Number(looksOf(b) > 0 || b.trouble) - Number(looksOf(a) > 0 || a.trouble) || b.at - a.at);
  const open = sorted.filter((one) => one.approved !== one.version);
  const approved = sorted.filter((one) => one.approved === one.version);
  const rows = (lines: readonly Line[]) => (
    <ul className="rv-list">
      {lines.map((line) => (
        <li key={line.id} data-review={line.id}>
          <button type="button" className="rv-open" onClick={() => onOpen(line.id)}>
            <span className="rv-title">{line.title}</span>
            <span className="rv-meta">{[line.by, `version ${line.version}`, ago(line.at)].filter((one) => one !== "").join(", ")}</span>
          </button>
          {asking === line.id ? (
            <Sure onYes={() => void remove(line.id)} onNo={() => keep(line.id)} />
          ) : (
            <>
              <State line={line} />
              <Button look="quiet" className="rv-delete" aria-label={`Delete “${line.title}”`} onClick={() => setAsking(line.id)}>Delete</Button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <div ref={list} className="rv-reviews">
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date. Teammates isn't answering.</Problem>}
      <div className="rv-tools">
        <p className="rv-hint">Press Review under a teammate's reply to start one here.</p>
        <span className="rv-space" />
        <Button look="quiet" onClick={onSample}>Sample</Button>
        <Button onClick={() => setPasting(true)}>Paste a document</Button>
      </div>
      {open.length === 0 ? null : rows(open)}
      {approved.length === 0 ? null : (
        <section aria-label="Approved" className="rv-group">
          <h3>Approved</h3>
          {rows(approved)}
        </section>
      )}
    </div>
  );
}
function Sure({ onYes, onNo }: { onYes: () => void; onNo: () => void }) {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => no.current?.focus(), []);
  useEscape(true, onNo);
  return (
    <span className="rv-actions rv-sure" role="group" aria-label="Delete this review and all its versions?">
      <span className="rv-meta">Delete this review?</span>
      <button ref={no} type="button" className="rv-btn" onClick={onNo}>Keep</button>
      <Button look="danger" onClick={onYes}>Delete</Button>
    </span>
  );
}

const PASTED = "draft-review:pasted";
function pasted(): string {
  try {
    return localStorage.getItem(PASTED) ?? "";
  } catch {
    return ""; // A browser that keeps nothing.
  }
}
function Paste({ onStart, onCancel }: { onStart: (from: Start) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(pasted);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    // Kept over a reload, which closes the sheet.
    try {
      if (text === "") localStorage.removeItem(PASTED);
      else localStorage.setItem(PASTED, text);
    } catch {
      // Too long for this browser to keep. It is still in the box.
    }
  }, [text]);
  useEscape(true, onCancel);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await onStart({ text });
      setText("");
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  const long = text.length > MOST.text;
  return (
    <form className="rv-paste" onSubmit={(event) => void submit(event)}>
      <label htmlFor="rv-paste">Paste the document, as Markdown or plain text</label>
      <textarea id="rv-paste" ref={field} className="rv-field" rows={16} value={text} onChange={(event) => setText(event.target.value)} />
      {long ? <p className="rv-warn">That's {text.length.toLocaleString()} characters. A review can hold {MOST.text.toLocaleString()}.</p> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="rv-actions">
        <Button type="submit" look="primary" disabled={busy || long || text.trim() === ""}>Start the review</Button>
        <Button look="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
