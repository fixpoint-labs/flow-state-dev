/** Voice Print's screen (`teammates.sheets`): ask for a draft, edit it, see what was learned. `item` is a draft to open. */
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Act, type Line, type Mate, useActs, useArrivals, useAskFor, useDraft, useLearn, useMates, useShown } from "./api";
import { compare } from "./edits";
import { Marked, Print } from "./print";
import { type Draft, LONGEST, type Mark, MOST, PATIENCE, type Rule, said, verdict } from "./rules";
import { sharePicture } from "./picture";
import { Rules, Writers } from "./rules-list";
import { SAMPLE } from "./sample";
import { errorText, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import "./voice-print.css";

export default function MainSheet({ item }: { item?: string }) {
  const { value, failed, refresh } = useShown();
  const { act, problem } = useActs(refresh);
  const learn = useLearn(refresh);
  const mates = useMates();
  const top = useStartAtTop(item === undefined ? undefined : ".vp-detail");
  useArrivals(value?.drafts, act);
  const [open, setOpen] = useState(item);
  // The sheet stays mounted when a reply button opens it on another draft.
  useEffect(() => {
    if (item !== undefined) setOpen(item);
  }, [item]);
  const drafts = value?.drafts;
  // Opened on nothing in particular: go on with the newest draft still to edit.
  const looked = useRef(item !== undefined);
  useEffect(() => {
    if (looked.current || drafts === undefined) return;
    looked.current = true;
    setOpen((now) => now ?? drafts.filter((draft) => draft.state === "ready").at(-1)?.id);
  }, [drafts]);
  // A draft that arrives while nothing else is open opens itself.
  const states = useRef(new Map<string, string>());
  useEffect(() => {
    for (const { id, state } of drafts ?? []) {
      if (state === "ready" && states.current.get(id) === "writing") setOpen((now) => (now === undefined || now === id ? id : now));
      states.current.set(id, state);
    }
  }, [drafts]);
  const [live, setLive] = useState<{ id: string; marks: readonly Mark[] }>();
  const onMarks = useCallback((id: string, marks: readonly Mark[]) => setLive({ id, marks }), []);
  const [fresh, setFresh] = useState<string>();
  const finish = async (id: string, final: string) => {
    if ((await act("finish", { id, final })) === undefined) return false;
    setFresh(id);
    void learn(id);
    return true;
  };

  const rules = value?.voice.rules ?? [];
  const started = drafts !== undefined && drafts.length + rules.length > 0;
  const editing = drafts?.some((draft) => draft.id === open && draft.state === "ready") === true;
  // Until the first draft is here there is nothing to ask for next.
  const waiting = drafts !== undefined && drafts.length > 0 && drafts.every((draft) => draft.state === "writing" && draft.problem === null);
  const writers = mates?.filter((mate) => value?.voice.writers.includes(mate.id)) ?? [];
  const [words, setWords] = useState("");
  const askFor = useAskFor(act);
  /** Have a draft that never came written again, by the same teammate if they still follow the rules. */
  const again = async (draft: Line): Promise<string | undefined> => {
    const mate = writers.find((one) => one.name === draft.by) ?? writers[0];
    if (mate === undefined) return "Switch on a teammate below first.";
    try {
      const id = await askFor(mate, draft.ask, rules.length);
      if (id === undefined) return undefined;
      setOpen(id);
      await act("remove", { id: draft.id });
      return undefined;
    } catch (error) {
      return `${mate.name} didn’t get that. ${errorText(error)}`;
    }
  };
  const ask = <AskFor act={act} words={words} setWords={setWords} writers={writers} loaded={mates !== undefined} rules={rules.length} first={!started} onAsked={setOpen} />;
  const title = drafts === undefined ? "" : headline(drafts, rules, fresh);
  const heading = useRef<HTMLHeadingElement>(null);
  const state = drafts?.find((draft) => draft.id === open)?.state;
  useEffect(() => {
    // The editor closed and took the keyboard with it.
    if (state === "done" && lostFocus()) heading.current?.focus({ preventScroll: true });
  }, [state]);
  return (
    <div className="vp-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your drafts didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {drafts === undefined ? (
        failed === undefined ? <Loading label="Loading your drafts" /> : null
      ) : !started ? (
        <>
          <h2 className="vp-title">Edit a few drafts. Writer learns to write like you.</h2>
          <Sample />
          {ask}
        </>
      ) : (
        <>
          <h2 ref={heading} tabIndex={-1} className="vp-title" key={title}>
            {title}
          </h2>
          <Announce>{title}</Announce>
          <Print drafts={drafts} open={open} onOpen={setOpen} live={live?.id === open ? live?.marks : undefined}>
            {(draft) => <Opened key={draft.id} draft={draft} drafts={drafts} act={act} onMarks={onMarks} onFinish={finish} onLearn={learn} onAgain={again} rules={rules} onRemoved={() => setOpen(undefined)} />}
          </Print>
          {editing || waiting ? null : ask}
          {rules.length > 0 || drafts.some((draft) => draft.learning === "read") || (writers.length === 0 && mates !== undefined) ? (
            <Rules rules={rules} act={act} fresh={fresh}>
              {mates === undefined ? null : <Writers mates={mates} writers={value!.voice.writers} act={act} />}
            </Rules>
          ) : null}
          {rules.length === 0 && !drafts.some((draft) => draft.state === "done") ? null : (
            <div className="vp-forget">
              <Sure ask="Delete all rules and drafts" yes="Delete all of it" onYes={() => void act("forget")} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

const lostFocus = () => document.activeElement === null || document.activeElement === document.body;

/** What matters most right now, in one line. */
function headline(drafts: readonly Line[], rules: readonly Rule[], fresh: string | undefined): string {
  const last = drafts.at(-1);
  const done = drafts.some((draft) => draft.state === "done");
  if (!done && last?.state === "writing") return last.problem === null ? `${last.by} is writing your draft.` : "The draft didn’t come.";
  if (!done && drafts.length > 0) return "Edit the draft until it sounds like you.";
  const just = drafts.find((draft) => draft.id === fresh && draft.learning === "read");
  const taught = just === undefined ? 0 : rules.filter((rule) => rule.proofs[0]?.draft === just.id).length;
  if (just !== undefined && taught > 0) return `${said(just.marks.length)} taught ${taught === 1 ? "1 rule" : `${taught} rules`}.`;
  return verdict(drafts) || "Your rules";
}

/** Six invented drafts, to look through before there are any. */
function Sample() {
  const [open, setOpen] = useState<string>();
  const drafts: Line[] = SAMPLE.drafts.map((draft) => ({ ...draft, hasText: true }));
  return (
    <div className="vp-sample">
      <p>
        <strong>Sample.</strong> The first draft took 12 edits. The sixth took none. Press a line to see its edits.
      </p>
      <Print drafts={drafts} open={open} onOpen={setOpen}>
        {(line) => {
          const draft = SAMPLE.drafts.find((one) => one.id === line.id)!;
          return <Marked id={draft.id} original={draft.original} final={draft.final} rules={SAMPLE.rules} />;
        }}
      </Print>
    </div>
  );
}

function AskFor({ act, words: ask, setWords: setAsk, writers, loaded, rules, first, onAsked }: { act: Act; /** Held by the sheet, so a draft that opens meanwhile doesn't lose them. */ words: string; setWords: (words: string) => void; writers: readonly Mate[]; loaded: boolean; rules: number; first: boolean; onAsked: (id: string) => void }) {
  const askFor = useAskFor(act);
  const field = useRef<HTMLTextAreaElement>(null);
  const [by, setBy] = useState("");
  useEffect(() => {
    // The first thing to do. Not on touch, where it would raise the keyboard over the sample.
    if (first && !window.matchMedia("(pointer: coarse)").matches) field.current?.focus({ preventScroll: true });
  }, [first]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const mate = writers.find((one) => one.id === by) ?? writers[0];
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (mate === undefined || busy) return;
    if (ask.trim() === "") return field.current?.focus();
    setBusy(true);
    setProblem(undefined);
    try {
      const id = await askFor(mate, ask.trim(), rules);
      if (id !== undefined) {
        setAsk("");
        onAsked(id);
      }
    } catch (error) {
      setProblem(`${mate.name} didn’t get that. ${errorText(error)}`);
    }
    setBusy(false);
  };
  return (
    <form className="vp-ask" onSubmit={(event) => void send(event)}>
      <label htmlFor="vp-ask">{first ? "What do you need written?" : rules === 0 ? "What’s next to write?" : `Ask for another. ${mate?.name ?? "Your writer"} now follows ${rules === 1 ? "this rule" : `these ${rules} rules`}.`}</label>
      <textarea
        ref={field}
        id="vp-ask"
        className="vp-field"
        rows={2}
        maxLength={LONGEST.ask}
        placeholder={first ? "An email to customers: the launch moves to Thursday" : undefined}
        value={ask}
        onChange={(event) => setAsk(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && void send(event)}
      />
      <div className="vp-acts">
        <Button type="submit" look="primary" disabled={busy || mate === undefined}>
          {busy ? "Sending" : "Write a draft"}
        </Button>
        {writers.length < 2 ? null : (
          <select className="vp-field" aria-label="Who writes it" value={mate?.id} onChange={(event) => setBy(event.target.value)}>
            {writers.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        )}
        <span className="vp-hint">{loaded && mate === undefined ? (first ? "No teammate here can write it. Press “Edit as mine” under a teammate’s reply instead." : "Switch on a teammate below first.") : first ? "" : "Or press “Edit as mine” under any teammate’s reply."}</span>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

interface OpenedProps {
  readonly draft: Line;
  readonly drafts: readonly Line[];
  readonly act: Act;
  readonly rules: readonly Rule[];
  readonly onMarks: (id: string, marks: readonly Mark[]) => void;
  readonly onFinish: (id: string, final: string) => Promise<boolean>;
  readonly onLearn: (id: string) => Promise<string | undefined>;
  readonly onAgain: (draft: Line) => Promise<string | undefined>;
  readonly onRemoved: () => void;
}

/** A draft on its way, or one that never came. After a while with nothing, it can be asked for again: Teammates may have stopped in the middle. */
function Coming({ draft, onAgain, remove }: Pick<OpenedProps, "draft" | "onAgain"> & { remove: React.ReactNode }) {
  const [late, setLate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LATE);
    return () => clearTimeout(timer);
  }, []);
  const again = async () => {
    setBusy(true);
    setProblem(await onAgain(draft));
    setBusy(false);
  };
  return (
    <>
      {(problem ?? draft.problem) === null ? null : <Problem>{problem ?? draft.problem}</Problem>}
      <div className="vp-acts">
        {draft.problem !== null || late ? (
          <Button look={draft.problem === null ? undefined : "primary"} disabled={busy} onClick={() => void again()}>
            {busy ? "Asking" : "Ask again"}
          </Button>
        ) : null}
        {draft.problem !== null ? null : <span className="vp-hint">{late ? "This is taking longer than usual." : "You can close this and come back."}</span>}
        {remove}
      </div>
    </>
  );
}
/** How often a save that failed is tried again before the next change. */
const RETRIES = 10;
/** How long a draft may take before the screen offers to ask again. */
const LATE = 30_000;

/** One draft: on its way, to edit, or marked up. */
function Opened(props: OpenedProps) {
  const { draft, act, onRemoved } = props;
  const remove = <Sure ask="Remove draft" yes="Remove this draft" onYes={() => void act("remove", { id: draft.id }).then(onRemoved)} />;
  if (draft.state === "writing") return <Coming draft={draft} onAgain={props.onAgain} remove={remove} />;
  if (!draft.hasText)
    return (
      <div className="vp-acts">
        <span className="vp-hint">Only the line is kept of older drafts.</span>
        {remove}
      </div>
    );
  return <Text {...props} remove={remove} />;
}

function Text(props: OpenedProps & { remove: React.ReactNode }) {
  const { value, failed, refresh } = useDraft(props.draft.id);
  if (value === undefined) return failed === undefined ? <Loading label="Loading the draft" /> : <Problem onRetry={refresh}>The draft didn’t load.</Problem>;
  // The list is read apart from the text, so either may be a moment behind.
  if (value.draft === null) return <Loading label="Loading the draft" />;
  return props.draft.state === "done" || value.draft.state === "done" ? <Done {...props} text={value.draft} /> : <Editor {...props} text={value.draft} />;
}

function Editor({ text, act, rules, onMarks, onFinish, remove }: OpenedProps & { text: Draft; remove: React.ReactNode }) {
  // What is typed here and not yet read back. A field left alone shows what another window stored.
  const [mine, setMine] = useState<string>();
  const [busy, setBusy] = useState(false);
  const shown = mine ?? text.final;
  /** The text known to be stored, and the text on its way there. */
  const stored = useRef(text.final);
  const sending = useRef<string | undefined>(undefined);
  const failures = useRef(0);
  const [, settled] = useState(0);
  /** Finished here: nothing typed is left to save. */
  const over = useRef(false);
  const last = useRef(mine);
  last.current = mine;
  const send = useCallback(
    (words: string) => {
      sending.current = words;
      return act("typed", { id: text.id, final: words }).then((held) => {
        if (held !== undefined) stored.current = words;
        failures.current = held === undefined ? failures.current + 1 : 0;
        if (sending.current === words) sending.current = undefined;
        settled((now) => now + 1);
      });
    },
    [act, text.id],
  );
  const held = sending.current ?? stored.current;
  useEffect(() => {
    if (mine === undefined || mine === held || failures.current > RETRIES) return;
    // After a failure, more slowly: Teammates may be starting again.
    const timer = setTimeout(() => void (over.current || send(mine)), failures.current === 0 ? 600 : 3_000);
    return () => clearTimeout(timer);
    // A failure leaves `held` as it was before, so it counts too.
  }, [mine, held, send, failures.current]);
  // Closed before it was known to be saved: save it now, also over one still on its way.
  useEffect(
    () => () => {
      if (!over.current && last.current !== undefined && (last.current !== stored.current || sending.current !== undefined)) void act("typed", { id: text.id, final: last.current });
    },
    [act, text.id],
  );
  useEffect(() => {
    if (sending.current !== undefined) return;
    if (mine === undefined) stored.current = text.final;
    // Read back, and nothing typed since.
    else if (text.final === mine && stored.current === mine) setMine(undefined);
  }, [text.final, mine, held]);

  const { edits } = useMemo(() => compare(text.original, shown), [text.original, shown]);
  // The draft's line above the editor draws them as they are typed.
  useEffect(() => onMarks(text.id, edits), [onMarks, text.id, edits]);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // As tall as its text.
    box.current!.style.height = "auto";
    box.current!.style.height = `${box.current!.scrollHeight + 2}px`;
  }, [shown]);
  useEffect(() => {
    // Here at last. Go on from the top of the draft, unless the keyboard is busy elsewhere.
    if (lostFocus()) {
      box.current!.focus({ preventScroll: true });
      box.current!.setSelectionRange(0, 0);
      box.current!.closest("li")?.scrollIntoView?.({ block: "nearest" });
    }
  }, []);
  const done = async () => {
    setBusy(true);
    over.current = true;
    over.current = await onFinish(text.id, shown);
    setBusy(false);
  };
  return (
    <>
      <textarea ref={box} className="vp-field vp-editor" aria-label="The draft. Edit it until it sounds like you." spellCheck value={shown} disabled={busy} onChange={(event) => {
          failures.current = 0;
          setMine(event.target.value);
        }}
      />
      <div className="vp-acts">
        <Button look={edits.length === 0 && rules.length === 0 ? undefined : "primary"} disabled={busy || shown.trim() === ""} onClick={() => void done()}>
          {edits.length === 0 ? "Good as it is" : `Learn from ${said(edits.length)}`}
        </Button>
        {remove}
        <span className="vp-hint">{rules.length === 0 ? "Change anything you’d say differently. Each change is an edit." : text.rules === null ? `${text.by} wrote this in a conversation.` : text.rules === 0 ? `${text.by} had no rules yet.` : `${text.by} had ${text.rules === 1 ? "1 rule" : `${text.rules} rules`} to follow.`}</span>
      </div>
    </>
  );
}

function Done({ draft, drafts, text, rules, onLearn, remove }: OpenedProps & { text: Draft; remove: React.ReactNode }) {
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState(false);
  // A lost answer shows once patience runs out, with nothing else changing on screen.
  const [, look] = useState(0);
  useEffect(() => {
    if (draft.learning !== "reading") return;
    const timer = setTimeout(() => look((now) => now + 1), Math.max(0, draft.readingSince + PATIENCE - Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [draft.learning, draft.readingSince]);
  const slow = draft.learning === "reading" && Date.now() - draft.readingSince > PATIENCE;
  const again = () => {
    setProblem(undefined);
    void onLearn(draft.id).then(setProblem);
  };
  const taught = rules.some((rule) => rule.proofs.some((proof) => proof.draft === draft.id));
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text.final);
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    } catch {
      setCopyFailed(true);
    }
  };
  // The finish: a draft left as it was, after ones that weren't.
  const upTo = drafts.slice(0, drafts.findIndex((one) => one.id === draft.id) + 1).filter((one) => one.state === "done");
  const flat = draft.marks.length === 0 && upTo.some((one) => one.marks.length > 0);
  return (
    <>
      {flat ? <Finish drafts={upTo} /> : null}
      <Marked id={draft.id} original={text.original} final={text.final} rules={rules} />
      <div role="status">
        {draft.learning === "reading" && !slow ? <p className="vp-reading">Reading your edits</p> : null}
        {draft.learning === "read" && !taught ? <p className="vp-hint">{rules.length >= MOST.rules ? `Nothing new was learned: ${MOST.rules} rules is the most it holds. Delete one to make space.` : "No rule came from these edits. They looked like facts or one-offs."}</p> : null}
      </div>
      {draft.learning === "waiting" || slow ? (
        <div className="vp-note" data-tone={draft.problem === null && !slow ? undefined : "problem"}>
          <span>{problem ?? draft.problem ?? (slow ? "Reading these edits stopped before it finished." : "These edits haven’t been read yet.")}</span>
          <Button onClick={again}>{draft.problem === null && !slow ? "Learn from them" : "Try again"}</Button>
        </div>
      ) : null}
      <div className="vp-acts">
        <Button onClick={() => void copy()}>{copied ? "Copied" : draft.marks.length === 0 ? "Copy the draft" : "Copy your version"}</Button>
        {remove}
        {copyFailed ? <span className="vp-hint">Copying isn’t allowed here. Select the text instead.</span> : null}
      </div>
    </>
  );
}

/** Not one edit: said large, with a picture of the way there to share. */
function Finish({ drafts }: { drafts: readonly Line[] }) {
  const [shared, setShared] = useState<string>();
  const share = async () => {
    try {
      setShared(await sharePicture(`My first draft took ${said(drafts[0]!.marks.length)}. This one took none.`, drafts));
    } catch (error) {
      setShared(errorText(error));
    }
  };
  return (
    <div className="vp-finish">
      <p>Not one edit.</p>
      <Button onClick={() => void share()}>{shared ?? "Copy as a picture"}</Button>
      <span className="vp-hint">Only the lines and counts, none of your words.</span>
    </div>
  );
}

/** A button that asks once more before it acts. */
function Sure({ ask, yes, onYes }: { ask: string; yes: string; onYes: () => void }) {
  const [sure, setSure] = useState(false);
  const frame = useRef<HTMLSpanElement>(null);
  const keep = () => {
    setSure(false);
    requestAnimationFrame(() => frame.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  if (!sure)
    return (
      <span ref={frame}>
        <Button look="quiet" onClick={() => setSure(true)}>
          {ask}
        </Button>
      </span>
    );
  return (
    <span className="vp-acts" role="group" aria-label={`${ask}?`}>
      <Button look="danger" onClick={onYes}>
        {yes}
      </Button>
      <Button look="quiet" autoFocus onClick={keep}>
        Keep it
      </Button>
    </span>
  );
}
