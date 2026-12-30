/** Draft Review's page: the review that is open, a place to paste a new one, or the way to either. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, Welcome, errorText, newId } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { type Links, NEW, useList, useReview, useRunner, useSample } from "./api";
import { useEscape } from "./keys";
import { Review } from "./review";
import { MOST } from "./rules";
import { sample } from "./sample";
import "./draft-review.css";

/** Stands in an address where a review's id would. */
const SAMPLE = "sample";

export function DraftReview({ open, onOpen, links }: { open: string | undefined; onOpen: (id?: string) => void; links: Links }) {
  const back = () => onOpen();
  if (open === undefined) return <Start onOpen={onOpen} />;
  if (open === NEW) return <Paste onOpen={onOpen} onCancel={back} />;
  if (open === SAMPLE) return <Sample onLeave={back} links={links} />;
  return <Stored key={open} id={open} onOpen={onOpen} links={links} />;
}

function Sample({ onLeave, links }: { onLeave: () => void; links: Links }) {
  const [first] = useState(sample);
  const held = useSample(first);
  return <Review held={held} onRemoveSample={onLeave} links={links} />;
}
function Stored({ id, onOpen, links }: { id: string; onOpen: (id?: string) => void; links: Links }) {
  const { held, gone, failed, refresh } = useReview(id);
  return (
    <>
      {failed === undefined ? null : <Problem onRetry={refresh}>{held === undefined ? "This review didn't load." : "This may be out of date. Workstation isn't answering."}</Problem>}
      {gone ? (
        <Welcome icon={<PluginIcon size={64} />} title="This review was deleted" actions={<Button look="primary" onClick={() => onOpen(NEW)}>New draft</Button>}>
          The reply it came from is still in its conversation.
        </Welcome>
      ) : held === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : (
        <Review held={held} remove={<Remove id={id} onRemoved={() => onOpen()} />} links={links} />
      )}
    </>
  );
}

/** The first screen, and what stands beside the list while nothing in it is picked. */
function Start({ onOpen }: { onOpen: (id: string) => void }) {
  const { reviews, failed, refresh } = useList();
  if (reviews === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>Your drafts didn't load.</Problem>;
  const none = reviews.length === 0;
  return (
    <Welcome
      icon={<PluginIcon size={64} />}
      title={none ? "Comment on a draft, get back a version that answers you" : "Pick a draft from the list"}
      actions={
        <>
          <Button look="primary" onClick={() => onOpen(NEW)}>Paste a document</Button>
          <Button look="quiet" onClick={() => onOpen(SAMPLE)}>Show me a sample</Button>
        </>
      }
    >
      {none ? "Every change is marked and tied to the comment that asked for it. You can also press Review under any long reply from a teammate." : "Or start a new one: paste it here, or press Review under any long reply from a teammate."}
    </Welcome>
  );
}

function Remove({ id, onRemoved }: { id: string; onRemoved: () => void }) {
  const run = useRunner();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const button = useRef<HTMLSpanElement>(null);
  const kept = useRef(false);
  // The button that had the keyboard is gone, so it goes back to the one that asked.
  useEffect(() => {
    if (!asking && kept.current) button.current?.querySelector("button")?.focus();
    kept.current = false;
  }, [asking]);
  const remove = async () => {
    try {
      await run("remove", { id });
      onRemoved();
    } catch (error) {
      setProblem(`It wasn't deleted. ${errorText(error)}`);
      setAsking(false);
    }
  };
  const keep = () => {
    kept.current = true;
    setAsking(false);
  };
  if (asking) return <Sure onYes={() => void remove()} onNo={keep} />;
  return (
    <span ref={button} className="rv-actions">
      {problem === undefined ? null : <span role="alert" className="rv-meta">{problem}</span>}
      <Button look="quiet" onClick={() => setAsking(true)}>Delete</Button>
    </span>
  );
}
function Sure({ onYes, onNo }: { onYes: () => void; onNo: () => void }) {
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => no.current?.focus(), []);
  useEscape(true, onNo);
  return (
    <span className="rv-actions" role="group" aria-label="Delete this review and all its versions?">
      <span className="rv-meta">Delete this review?</span>
      <button ref={no} type="button" className="wsp-btn" onClick={onNo}>Keep</button>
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
function Paste({ onOpen, onCancel }: { onOpen: (id: string) => void; onCancel: () => void }) {
  const run = useRunner();
  const [text, setText] = useState(pasted);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    // Kept over a reload.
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
      const made = await run<{ id?: string; refused?: string }>("open", { id: newId("r"), text });
      if (made.id === undefined) throw new Error(made.refused ?? "The review wasn't started.");
      setText("");
      onOpen(made.id);
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  const long = text.length > MOST.text;
  return (
    <form className="rv-paste" onSubmit={(event) => void submit(event)}>
      <label htmlFor="rv-paste">Paste the document, as Markdown or plain text</label>
      <textarea id="rv-paste" ref={field} className="wsp-field" rows={16} value={text} onChange={(event) => setText(event.target.value)} />
      {long ? <p className="rv-warn">That's {text.length.toLocaleString()} characters. A review can hold {MOST.text.toLocaleString()}.</p> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="rv-actions">
        <Button type="submit" look="primary" disabled={busy || long || text.trim() === ""}>Start the review</Button>
        <Button look="quiet" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
