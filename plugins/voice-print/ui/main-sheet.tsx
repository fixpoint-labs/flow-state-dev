/** Voice Print's screen (`teammates.sheets`): ask for a draft, edit it, see what was learned. `item` is a draft to open. */
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { type Act, type Line, type Mate, useActs, useArrivals, useAskFor, useDraft, useLearn, useMates, useShown } from "./api";
import { compare } from "./edits";
import { Marked, Print } from "./print";
import { type Draft, LONGEST, type Mark, PATIENCE, said, verdict } from "./rules";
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
  const top = useStartAtTop();
  useArrivals(value?.drafts, act);
  const [open, setOpen] = useState(item);
  useEffect(() => {
    if (item !== undefined) setOpen(item);
  }, [item]);
  // A draft that arrives while nothing else is open opens itself.
  const drafts = value?.drafts;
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

  const started = drafts !== undefined && drafts.length + value!.voice.rules.length > 0;
  const editing = drafts?.some((draft) => draft.id === open && draft.state === "ready") === true;
  const writers = mates?.filter((mate) => value?.voice.writers.includes(mate.id)) ?? [];
  const ask = <AskFor act={act} writers={writers} loaded={mates !== undefined} rules={value?.voice.rules.length ?? 0} first={!started} onAsked={setOpen} />;
  return (
    <div className="vp-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your drafts didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {drafts === undefined ? (
        failed === undefined ? <Loading label="Loading your drafts" /> : null
      ) : !started ? (
        <>
          <h2 className="vp-title">Edit a few drafts. Your teammates learn to write like you.</h2>
          {ask}
          <Sample />
        </>
      ) : (
        <>
          <h2 className="vp-title" key={verdict(drafts)}>
            {verdict(drafts) || "Edit the draft until it sounds like you."}
          </h2>
          <Announce>{verdict(drafts)}</Announce>
          <Print drafts={drafts} open={open} onOpen={setOpen} live={live?.id === open ? live?.marks : undefined}>
            {(draft) => <Opened key={draft.id} draft={draft} act={act} onMarks={onMarks} onFinish={finish} onLearn={learn} rules={value!.voice.rules} onRemoved={() => setOpen(undefined)} />}
          </Print>
          {editing ? null : ask}
          {value!.voice.rules.length > 0 || drafts.some((draft) => draft.learning === "read") ? <Rules rules={value!.voice.rules} act={act} fresh={fresh} /> : null}
          {mates === undefined || (value!.voice.rules.length === 0 && writers.length > 0) ? null : <Writers mates={mates} writers={value!.voice.writers} act={act} />}
          <Forget act={act} />
        </>
      )}
    </div>
  );
}

/** Six invented drafts, to look through before there are any. */
function Sample() {
  const [open, setOpen] = useState<string | undefined>("sample-0");
  const drafts: Line[] = SAMPLE.drafts.map((draft) => ({ ...draft, hasText: true }));
  return (
    <div className="vp-sample">
      <p>
        <strong>Sample.</strong> Six invented drafts. Each spike is an edit. The first took 12, the sixth none.
      </p>
      <Print below drafts={drafts} open={open} onOpen={(id) => setOpen((now) => id ?? now)}>
        {(line) => {
          const draft = SAMPLE.drafts.find((one) => one.id === line.id)!;
          return <Marked id={draft.id} original={draft.original} final={draft.final} rules={SAMPLE.rules} />;
        }}
      </Print>
    </div>
  );
}

function AskFor({ act, writers, loaded, rules, first, onAsked }: { act: Act; writers: readonly Mate[]; loaded: boolean; rules: number; first: boolean; onAsked: (id: string) => void }) {
  const askFor = useAskFor(act);
  const [ask, setAsk] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const [by, setBy] = useState("");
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
      <label htmlFor="vp-ask">{first ? "What do you need written?" : "What’s next to write?"}</label>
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
        <span className="vp-hint">{loaded && mate === undefined ? (first ? "No teammate here can write it." : "Switch on a teammate below first.") : "Or press “Edit as mine” under any teammate’s reply."}</span>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </form>
  );
}

interface OpenedProps {
  readonly draft: Line;
  readonly act: Act;
  readonly rules: Parameters<typeof Marked>[0]["rules"];
  readonly onMarks: (id: string, marks: readonly Mark[]) => void;
  readonly onFinish: (id: string, final: string) => Promise<boolean>;
  readonly onLearn: (id: string) => Promise<string | undefined>;
  readonly onRemoved: () => void;
}

/** One draft: on its way, to edit, or marked up. */
function Opened(props: OpenedProps) {
  const { draft, act, onRemoved } = props;
  const remove = <Sure ask="Remove draft" yes="Remove this draft" onYes={() => void act("remove", { id: draft.id }).then(onRemoved)} />;
  if (draft.state === "writing")
    return draft.problem === null ? (
      <p className="vp-hint">{draft.by} is writing it. You can close this and come back.</p>
    ) : (
      <>
        <Problem>{draft.problem}</Problem>
        <div className="vp-acts">{remove}</div>
      </>
    );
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

function Editor({ text, act, onMarks, onFinish, remove }: OpenedProps & { text: Draft; remove: React.ReactNode }) {
  // What is typed here and not yet read back. A field left alone shows what another window stored.
  const [mine, setMine] = useState<string>();
  const [busy, setBusy] = useState(false);
  const shown = mine ?? text.final;
  const saved = useRef(text.final);
  /** Finished here: nothing typed is left to save. */
  const over = useRef(false);
  useEffect(() => {
    if (mine === undefined || mine === saved.current) return;
    const timer = setTimeout(() => {
      if (over.current) return;
      saved.current = mine;
      void act("typed", { id: text.id, final: mine });
    }, 600);
    return () => clearTimeout(timer);
  }, [mine, act, text.id]);
  // Closed before it was saved: save it now.
  const last = useRef(mine);
  last.current = mine;
  useEffect(
    () => () => {
      if (!over.current && last.current !== undefined && last.current !== saved.current) void act("typed", { id: text.id, final: last.current });
    },
    [act, text.id],
  );
  useEffect(() => {
    if (mine !== undefined && text.final === mine) setMine(undefined);
  }, [text.final, mine]);

  const { edits } = compare(text.original, shown);
  const count = edits.length;
  useEffect(() => onMarks(text.id, compare(text.original, shown).edits), [onMarks, text.id, text.original, shown]);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // As tall as its text.
    box.current!.style.height = "auto";
    box.current!.style.height = `${box.current!.scrollHeight + 2}px`;
  }, [shown]);
  const done = async () => {
    setBusy(true);
    over.current = true;
    over.current = await onFinish(text.id, shown);
    setBusy(false);
  };
  return (
    <>
      <textarea ref={box} className="vp-field vp-editor" aria-label="The draft. Edit it until it sounds like you." spellCheck value={shown} disabled={busy} onChange={(event) => setMine(event.target.value)} />
      <div className="vp-acts">
        <Button look="primary" disabled={busy || shown.trim() === ""} onClick={() => void done()}>
          {count === 0 ? "Good as it is" : `Learn from ${said(count)}`}
        </Button>
        {remove}
        <span className="vp-hint">{text.rules === null ? `${text.by} wrote this in a conversation.` : text.rules === 0 ? `${text.by} had no rules yet.` : `${text.by} had ${text.rules === 1 ? "1 rule" : `${text.rules} rules`} to follow.`}</span>
      </div>
    </>
  );
}

function Done({ draft, text, rules, onLearn, remove }: OpenedProps & { text: Draft; remove: React.ReactNode }) {
  const [problem, setProblem] = useState<string>();
  const [copied, setCopied] = useState(false);
  const slow = draft.learning === "reading" && Date.now() - draft.readingSince > PATIENCE;
  const again = () => {
    setProblem(undefined);
    void onLearn(draft.id).then(setProblem);
  };
  const taught = rules.some((rule) => rule.proofs.some((proof) => proof.draft === draft.id));
  const copy = () =>
    void navigator.clipboard?.writeText(text.final).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    });
  return (
    <>
      <Marked id={draft.id} original={text.original} final={text.final} rules={rules} />
      <div role="status">
        {draft.learning === "reading" && !slow ? <p className="vp-reading">Reading your edits</p> : null}
        {draft.learning === "read" && !taught ? <p className="vp-hint">No rule came from these edits. They looked like facts or one-offs.</p> : null}
      </div>
      {draft.learning === "waiting" || slow ? (
        <div className="vp-note" data-tone={draft.problem === null && !slow ? undefined : "problem"}>
          <span>{problem ?? draft.problem ?? (slow ? "Reading these edits stopped before it finished." : "These edits haven’t been read yet.")}</span>
          <Button onClick={again}>{draft.problem === null && !slow ? "Learn from them" : "Try again"}</Button>
        </div>
      ) : null}
      <div className="vp-acts">
        <Button onClick={copy}>{copied ? "Copied" : "Copy your version"}</Button>
        {remove}
      </div>
    </>
  );
}

/** A button that asks once more before it acts. */
function Sure({ ask, yes, onYes }: { ask: string; yes: string; onYes: () => void }) {
  const [sure, setSure] = useState(false);
  if (!sure)
    return (
      <Button look="quiet" onClick={() => setSure(true)}>
        {ask}
      </Button>
    );
  return (
    <span className="vp-acts" role="group" aria-label={`${ask}?`}>
      <Button look="danger" onClick={onYes}>
        {yes}
      </Button>
      <Button look="quiet" autoFocus onClick={() => setSure(false)}>
        Keep it
      </Button>
    </span>
  );
}

const Forget = ({ act }: { act: Act }) => (
  <div className="vp-forget">
    <Sure ask="Start over" yes="Delete every rule and draft" onYes={() => void act("forget")} />
  </div>
);
