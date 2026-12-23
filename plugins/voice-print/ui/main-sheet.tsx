/** Voice Print's screen (`teammates.sheets`): the rules, a check of any text against them, and drafts to edit. `item` is a draft to open. */
import { useCallback, useEffect, useRef, useState } from "react";
import { type Line, useActs, useArrivals, useAskFor, useCheck, useLearn, useMates, useShown, useStudy } from "./api";
import { lostFocus, Sure } from "./buttons";
import { Check, NOTHING } from "./check";
import { AskFor, DraftList, Opened } from "./drafts";
import { Marked } from "./marked";
import { type Rule, said, verdict } from "./rules";
import { FromWriting, Rules, Writers } from "./rules-list";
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
  const [live, setLive] = useState<{ id: string; edits: number }>();
  const onCount = useCallback((id: string, edits: number) => setLive({ id, edits }), []);
  const [fresh, setFresh] = useState<string>();
  const finish = async (id: string, final: string) => {
    if ((await act("finish", { id, final })) === undefined) return false;
    setFresh(id);
    void learn(id);
    return true;
  };

  const askStudy = useStudy(refresh);
  const onStudy = useCallback(async (text: string) => (await askStudy(text)).added, [askStudy]);
  const check = useCheck();
  const [checking, setChecking] = useState(NOTHING);
  const rules = value?.voice.rules ?? [];
  const started = drafts !== undefined && drafts.length + rules.length > 0;
  // Where there is something to go on with, unless the user chose.
  const [chosen, setChosen] = useState<Tab | undefined>(item === undefined ? undefined : "drafts");
  useEffect(() => {
    if (item !== undefined) setChosen("drafts");
  }, [item]);
  const tab = chosen ?? (rules.length === 0 || drafts?.some((draft) => draft.state !== "done") ? "drafts" : "rules");
  useEffect(() => {
    // From then on it stays: deleting the last rule doesn't leave the rules, and its Undo.
    if (started) setChosen((now) => now ?? tab);
  }, [started, tab]);
  const editing = drafts?.some((draft) => draft.id === open && draft.state === "ready") === true;
  // Until the first draft is here there is nothing to ask for next.
  const waiting = drafts !== undefined && drafts.length > 0 && drafts.every((draft) => draft.state === "writing" && draft.problem === null);
  const writers = mates?.filter((mate) => value?.voice.writers.includes(mate.id)) ?? [];
  const [words, setWords] = useState("");
  const askFor = useAskFor(act);
  /** Have a draft that never came written again, by the same teammate if they still follow the rules. */
  const again = async (draft: Line): Promise<string | undefined> => {
    const mate = writers.find((one) => one.name === draft.by) ?? writers[0];
    if (mate === undefined) return "Switch on a teammate under Rules first.";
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
  const asked = (id: string) => {
    setOpen(id);
    setChosen("drafts");
  };
  const ask = <AskFor act={act} words={words} setWords={setWords} writers={writers} loaded={mates !== undefined} rules={rules.length} first={!started} onAsked={asked} />;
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
          <h2 className="vp-title">Have your teammates write the way you do</h2>
          <FromWriting onStudy={onStudy} />
          {ask}
          <Sample />
        </>
      ) : (
        <>
          <nav className="vp-tabs" aria-label="Voice Print">
            {(["rules", "check", "drafts"] as const).map((one) => (
              <button key={one} type="button" aria-current={tab === one ? "page" : undefined} onClick={() => setChosen(one)}>
                {TABS[one]}
                {one === "rules" && rules.length > 0 ? <span>{rules.length}</span> : null}
              </button>
            ))}
          </nav>
          {tab === "check" ? (
            <Check rules={rules.length} now={checking} set={setChecking} run={check} />
          ) : tab === "rules" ? (
            <>
              <Rules rules={rules} act={act} fresh={fresh} onStudy={onStudy}>
                {mates === undefined ? null : <Writers mates={mates} writers={value!.voice.writers} act={act} />}
              </Rules>
              <div className="vp-forget">
                <Sure ask="Delete all rules and drafts" yes="Delete all of it" onYes={() => void act("forget")} />
              </div>
            </>
          ) : (
            <>
              {title === "" ? null : (
                <h2 ref={heading} tabIndex={-1} className="vp-title" key={title}>
                  {title}
                </h2>
              )}
              <Announce>{title}</Announce>
              <DraftList drafts={drafts} open={open} onOpen={setOpen} live={live?.id === open ? live?.edits : undefined}>
                {(draft) => <Opened key={draft.id} draft={draft} act={act} onCount={onCount} onFinish={finish} onLearn={learn} onAgain={again} rules={rules} onRemoved={() => setOpen(undefined)} />}
              </DraftList>
              {editing || waiting ? null : ask}
            </>
          )}
        </>
      )}
    </div>
  );
}

type Tab = "rules" | "check" | "drafts";
const TABS: Record<Tab, string> = { rules: "Rules", check: "Check a text", drafts: "Drafts" };

/** What matters most right now, in one line. */
function headline(drafts: readonly Line[], rules: readonly Rule[], fresh: string | undefined): string {
  const last = drafts.at(-1);
  const done = drafts.some((draft) => draft.state === "done");
  if (!done && last?.state === "writing") return last.problem === null ? `${last.by} is writing your draft.` : "The draft didn’t come.";
  if (!done && drafts.length > 0) return "Edit the draft until it sounds like you.";
  const just = drafts.find((draft) => draft.id === fresh && draft.learning === "read");
  const taught = just === undefined ? 0 : rules.filter((rule) => rule.proofs[0]?.draft === just.id).length;
  if (just !== undefined && taught > 0) return `${said(just.edits)} taught ${taught === 1 ? "1 rule" : `${taught} rules`}.`;
  return verdict(drafts);
}

/** Whether the sample was put away in this browser. Storage may be off: then it comes back with the next visit. */
const PUT_AWAY = "voice-print.sample";
const putAway = () => {
  try {
    return localStorage.getItem(PUT_AWAY) !== null;
  } catch {
    return false;
  }
};
/** Six invented drafts, to look through before there are any. */
function Sample() {
  const [open, setOpen] = useState<string>();
  const [away, setAway] = useState(putAway);
  if (away) return null;
  const remove = () => {
    setAway(true);
    try {
      localStorage.setItem(PUT_AWAY, "1");
    } catch {}
  };
  return (
    <section className="vp-sample" aria-label="Sample">
      <div>
        <h3>Sample: one writer’s first six drafts</h3>
        <Button look="quiet" onClick={remove}>
          Remove the sample
        </Button>
      </div>
      <p className="vp-hint">Invented, to show how it goes. Press a draft to see its edits and the rules they taught.</p>
      <DraftList drafts={SAMPLE.drafts.map((draft) => ({ ...draft, hasText: true }))} open={open} onOpen={setOpen}>
        {({ id }) => {
          const draft = SAMPLE.drafts.find((one) => one.id === id)!;
          return <Marked id={draft.id} original={draft.original} final={draft.final} rules={SAMPLE.rules} />;
        }}
      </DraftList>
    </section>
  );
}
