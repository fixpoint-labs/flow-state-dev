/** Drafts: ask for one, edit it, and see what the edits taught. */
import { type FormEvent, type ReactNode, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Button, Loading, Problem, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { type Act, type Line, type Mate, useAskFor, useDraft } from "./api";
import { compare } from "./edits";
import { keep, unsaved } from "./kept";
import { Marked } from "./marked";
import { type Draft, LONGEST, MOST, PATIENCE, type Rule, said, tooLong } from "./rules";
import { Copy, lostFocus, Sure } from "./buttons";

const SHOWN = 8;

/** Every draft as a row, oldest first, with a bar as long as its count. An open one shows under its row, unless the screen shows it elsewhere. */
export function DraftList({ drafts, open, onOpen, live, children }: { drafts: readonly Line[]; open: string | undefined; onOpen: (id: string | undefined) => void; /** The edits so far of the draft being edited. */ live?: number; children?: (draft: Line) => ReactNode }) {
  const [all, setAll] = useState(false);
  const older = all || drafts.slice(0, -SHOWN).some((draft) => draft.id === open) ? 0 : Math.max(0, drafts.length - SHOWN);
  const edits = (draft: Line) => (draft.state === "done" ? draft.edits : draft.id === open ? (live ?? 0) : 0);
  const most = Math.max(1, ...drafts.map(edits));
  return (
    <div className="vp-drafts">
      {older === 0 ? null : (
        <Button look="quiet" onClick={() => setAll(true)}>
          Show {older} older
        </Button>
      )}
      <ol>
        {drafts.slice(older).map((draft) => {
          const here = open === draft.id;
          const count = edits(draft);
          return (
            <li key={draft.id} data-open={here || undefined}>
              <button type="button" className="vp-line" aria-expanded={children === undefined ? undefined : here} aria-current={(children === undefined && here) || undefined} onClick={() => onOpen(here ? undefined : draft.id)}>
                <span className="vp-line-title">{draft.title}</span>
                <span className="vp-line-bar" aria-hidden="true">
                  <i style={{ width: `${(count / most) * 100}%` }} />
                </span>
                <span className="vp-line-count">{draft.state === "writing" ? (draft.problem === null ? "Writing" : "Didn’t come") : draft.state === "ready" && count === 0 ? (here ? "0 edits" : "To edit") : count === 0 ? "No edits" : said(count)}</span>
              </button>
              {here && children !== undefined ? <div className="vp-detail">{children(draft)}</div> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The request being typed. */
const asking = keep("ask", "", (was) => was);
/** Ask a teammate for a draft that follows the rules. */
export function AskFor({ act, at, writers, loaded, rules, first, quiet, onAsked }: { /** Something else here is the next thing to do. */ quiet: boolean; act: Act; /** What is open. */ at: string; writers: readonly Mate[]; loaded: boolean; rules: number; first: boolean; onAsked: (id: string) => void }) {
  const askFor = useAskFor(act);
  const ask = asking.use();
  const long = tooLong(ask, LONGEST.ask);
  /** Where the user is. A draft asked for just before going elsewhere doesn't pull them back. */
  const place = useRef(at);
  place.current = at;
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const field = useRef<HTMLTextAreaElement>(null);
  const [by, setBy] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const mate = writers.find((one) => one.id === by) ?? writers[0];
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (mate === undefined || busy || long !== undefined) return;
    if (ask.trim() === "") return field.current?.focus();
    setBusy(true);
    setProblem(undefined);
    const from = at;
    try {
      const id = await askFor(mate, ask.trim(), rules);
      if (id !== undefined) {
        if (asking.get() === ask) asking.set("");
        if (here.current && place.current === from) onAsked(id);
      }
    } catch (error) {
      setProblem(`${mate.name} didn’t get that. ${errorText(error)}`);
    }
    setBusy(false);
  };
  return (
    <form className="vp-ask" onSubmit={(event) => void send(event)}>
      <label htmlFor="vp-ask">{first ? "Or have a draft written, and edit it" : rules === 0 ? "Have a draft written" : `Have a draft written by your ${rules === 1 ? "rule" : `${rules} rules`}`}</label>
      <textarea
        ref={field}
        id="vp-ask"
        className="wsp-field"
        rows={2}
        placeholder={first ? "An email to customers: the launch moves to Thursday" : undefined}
        value={ask}
        onChange={(event) => asking.set(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && void send(event)}
      />
      <div className="vp-acts">
        <Button type="submit" look={first || quiet ? undefined : "primary"} disabled={busy || mate === undefined || long !== undefined}>
          {busy ? "Sending" : "Write a draft"}
        </Button>
        {writers.length < 2 ? null : (
          <select className="wsp-field" aria-label="Who writes it" value={mate?.id} onChange={(event) => setBy(event.target.value)}>
            {writers.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        )}
        <span className="vp-hint">{loaded && mate === undefined ? (first ? "No teammate here can write it. Press “Edit as mine” under a teammate’s reply instead." : "Switch on a teammate under Rules first.") : first ? "Changes you make can teach it rules." : "Or press “Edit as mine” under any teammate’s reply."}</span>
      </div>
      {(long ?? problem) === undefined ? null : <Problem>{long ?? problem}</Problem>}
    </form>
  );
}

export interface OpenedProps {
  readonly draft: Line;
  readonly act: Act;
  readonly rules: readonly Rule[];
  /** Told how many edits there are so far, as they are typed. */
  readonly onCount: (id: string, edits: number) => void;
  readonly onFinish: (id: string, final: string) => Promise<boolean>;
  readonly onLearn: (id: string) => Promise<string | undefined>;
  readonly onAgain: (draft: Line) => Promise<string | undefined>;
  readonly onRemoved: () => void;
}

/** A draft on its way, or one that never came. After a while with nothing, it can be asked for again: Workstation may have stopped in the middle. */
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
        {draft.problem !== null ? null : <span className="vp-hint">{late ? "This is taking longer than usual." : "You can leave. The draft will be here when you come back."}</span>}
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
export function Opened(props: OpenedProps) {
  const { draft, act, onRemoved } = props;
  /** Finished or removed, here or in another window: nothing typed is left to save. */
  const over = useRef(false);
  const onRemove = async () => {
    over.current = true;
    if ((await act("remove", { id: draft.id })) === undefined) return void (over.current = false);
    unsaved.clear(draft.id);
    onRemoved();
  };
  const remove = <Sure ask="Remove draft" yes="Remove this draft" onYes={() => void onRemove()} />;
  if (draft.state === "writing") return <Coming draft={draft} onAgain={props.onAgain} remove={remove} />;
  if (!draft.hasText)
    return (
      <div className="vp-acts">
        <span className="vp-hint">The text of older drafts isn’t kept, only how many edits they took.</span>
        {remove}
      </div>
    );
  return <Text {...props} remove={remove} over={over} />;
}

function Text(props: OpenedProps & { remove: React.ReactNode; over: { current: boolean } }) {
  const { value, failed, answered, refresh } = useDraft(props.draft.id);
  /** What was typed in this window, until it is finished here. */
  const mine = useRef<string | undefined>(undefined);
  // A text from the last visit isn't edited: what is typed would be saved over a newer one.
  if (value === undefined || !answered) return failed === undefined ? <Loading label="Loading the draft" /> : <Problem onRetry={refresh}>The draft didn’t load.</Problem>;
  // The list is read apart from the text, so either may be a moment behind.
  if (value.draft === null) return <Loading label="Loading the draft" />;
  if (props.draft.state !== "done" && value.draft.state !== "done") return <Editor {...props} text={value.draft} mine={mine} />;
  props.over.current = true;
  const lost = value.draft.state === "done" && mine.current !== undefined && mine.current !== value.draft.final ? mine.current : undefined;
  return (
    <>
      {lost === undefined ? null : (
        <div className="wsp-note">
          <span>This draft was finished in another window, without your last changes here.</span>
          <Copy text={lost}>Copy your text</Copy>
        </div>
      )}
      <Done {...props} text={value.draft} />
    </>
  );
}

function Editor({ text, act, rules, onCount, onFinish, remove, over, mine: here }: OpenedProps & { text: Draft; remove: React.ReactNode; over: { current: boolean }; mine: { current: string | undefined } }) {
  // What is typed here and not yet read back. A field left alone shows what another window stored.
  const [mine, setMine] = useState<string | undefined>(() => unsaved.read(text.id, text.final));
  const [busy, setBusy] = useState(false);
  const shown = mine ?? text.final;
  /** The text known to be stored, and the text on its way there. */
  const stored = useRef(text.final);
  const sending = useRef<string | undefined>(undefined);
  const failures = useRef(0);
  const [, settled] = useState(0);
  useEffect(() => {
    // A finished draft can be opened again.
    over.current = false;
  }, [over]);
  const last = useRef(mine);
  last.current = mine;
  const closed = useRef(false);
  const send = useCallback(
    (words: string): Promise<void> => {
      sending.current = words;
      return act("typed", { id: text.id, final: words }).then((held) => {
        // The screen closed meanwhile, so nothing else tries again. Once, and the browser still holds the words.
        if (held === undefined && closed.current && !over.current && last.current === words) void act("typed", { id: text.id, final: words });
        if (held !== undefined) {
          stored.current = words;
          if (last.current === words) unsaved.clear(text.id);
        }
        failures.current = held === undefined ? failures.current + 1 : 0;
        if (sending.current === words) sending.current = undefined;
        settled((now) => now + 1);
      });
    },
    [act, text.id, over],
  );
  const held = sending.current ?? stored.current;
  useEffect(() => {
    if (mine === undefined || mine === held || failures.current > RETRIES) return;
    // After a failure, more slowly: Workstation may be starting again.
    const timer = setTimeout(() => void (over.current || send(mine)), failures.current === 0 ? 600 : 3_000);
    return () => clearTimeout(timer);
    // A failure leaves `held` as it was before, so it counts too.
  }, [mine, held, send, failures.current]);
  // Closed before it was known to be saved: save it now, unless it is on its way already.
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (!over.current && last.current !== undefined && last.current !== (sending.current ?? stored.current)) void send(last.current);
    };
  }, [send, over]);
  useEffect(() => {
    if (sending.current !== undefined) return;
    if (mine === undefined) stored.current = text.final;
    // Read back, and nothing typed since.
    else if (text.final === mine && stored.current === mine) setMine(undefined);
  }, [text.final, mine, held]);

  // Counting takes a moment in a long draft, so typing goes first.
  const counted = useDeferredValue(shown);
  const { edits } = useMemo(() => compare(text.original, counted), [text.original, counted]);
  // The draft's row above the editor counts along.
  useEffect(() => onCount(text.id, edits.length), [onCount, text.id, edits.length]);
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
    if (over.current) {
      here.current = undefined;
      unsaved.clear(text.id);
    }
    setBusy(false);
  };
  return (
    <>
      <textarea ref={box} className="wsp-field vp-editor" aria-label="The draft. Edit it until it sounds like you." spellCheck value={shown} disabled={busy} onChange={(event) => {
          failures.current = 0;
          setMine(event.target.value);
          here.current = event.target.value;
          unsaved.hold(text.id, [stored.current, ...(sending.current === undefined ? [] : [sending.current])], event.target.value);
        }}
      />
      <div className="vp-acts">
        <Button look={edits.length === 0 && rules.length === 0 ? undefined : "primary"} disabled={busy || shown.trim() === ""} onClick={() => void done()}>
          {edits.length === 0 ? "Good as it is" : `Learn from ${said(edits.length)}`}
        </Button>
        <Copy text={shown}>Copy</Copy>
        {remove}
        <span className="vp-hint">{rules.length === 0 ? "Change anything you’d say differently. Each change is an edit." : text.rules === null ? `${text.by} wrote this in a conversation.` : text.rules === 0 ? `${text.by} had no rules yet.` : `${text.by} had ${text.rules === 1 ? "1 rule" : `${text.rules} rules`} to follow.`}</span>
      </div>
    </>
  );
}

function Done({ draft, act, text, rules, onLearn, remove }: OpenedProps & { text: Draft; remove: React.ReactNode }) {
  const [problem, setProblem] = useState<string>();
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
  const taught = rules.filter((rule) => rule.proofs.some((proof) => proof.draft === draft.id));
  const waiting = taught.filter((rule) => !rule.on);
  return (
    <>
      {waiting.length === 0 ? null : (
        <div className="wsp-note">
          <span>{waiting.length === 1 ? "This draft taught a new rule. Your teammates follow it once you say yes." : `This draft taught ${waiting.length} new rules. Your teammates follow them once you say yes.`}</span>
          <Button look="primary" onClick={() => void act("accept", { ids: waiting.map((rule) => rule.id) })}>
            {waiting.length === 1 ? "Use it" : `Use all ${waiting.length}`}
          </Button>
        </div>
      )}
      <Marked id={draft.id} original={text.original} final={text.final} rules={rules} />
      <div role="status">
        {draft.learning === "reading" && !slow ? <p className="vp-reading">Reading your edits</p> : null}
        {draft.learning === "read" && (taught.length === 0 || rules.length >= MOST.rules) ? <p className="vp-hint">{rules.length >= MOST.rules ? `${MOST.rules} rules is the most it holds, so something these edits show may be left out. Delete a rule to make space.` : "No rule came from these edits. They looked like facts or one-offs."}</p> : null}
      </div>
      {draft.learning === "waiting" || slow ? (
        <div className="wsp-note" data-tone={draft.problem === null && !slow ? undefined : "problem"}>
          <span>{problem ?? draft.problem ?? (slow ? "Reading these edits stopped before it finished." : "These edits haven’t been read yet.")}</span>
          <Button onClick={again}>{draft.problem === null && !slow ? "Learn from them" : "Try again"}</Button>
        </div>
      ) : null}
      <div className="vp-acts">
        <Copy text={text.final}>{draft.edits === 0 ? "Copy the draft" : "Copy your version"}</Copy>
        <Button look="quiet" onClick={() => void act("reopen", { id: draft.id })}>
          Edit again
        </Button>
        {remove}
      </div>
    </>
  );
}
