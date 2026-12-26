/** Voice Print's screen: the rules, a check of any text against them, and drafts to edit. The page and the sheet both draw it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { type Line, useActs, useArrivals, useAskFor, useCheck, useLearn, useMates, useShown, useStudy } from "./api";
import { lostFocus, Sure } from "./buttons";
import { Check } from "./check";
import { AskFor, DraftList, Opened } from "./drafts";
import { keep, unsaved } from "./kept";
import { Marked } from "./marked";
import { inUse, MOST, type Rule, said, verdict } from "./rules";
import { type Deleted, FromWriting, Rules, Writers } from "./rules-list";
import { SAMPLE } from "./sample";
import { errorText, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import "./voice-print.css";

/** The rules deleted in this browser tab, to undo. */
const gone = keep<readonly Deleted[]>("deleted", [], (was) => was);
const onDeleted = (rule: Rule, at: number) => gone.set([...gone.get().filter((one) => one.rule.id !== rule.id), { rule, at }].slice(-MOST.rules));

export interface VoicePrintProps {
  /** What is open: a tab, or the id of a draft. Nothing: where there is something to go on with. */
  readonly at: string | undefined;
  readonly go: (at: string) => void;
  /** Room for two columns: a list and what it opens side by side. */
  readonly wide?: boolean;
}
export function VoicePrint({ at, go, wide = false }: VoicePrintProps) {
  const { value, failed, refresh } = useShown();
  const { act, problem } = useActs(refresh);
  const learn = useLearn(refresh);
  const mates = useMates();
  const top = useStartAtTop(at === undefined || isTab(at) ? undefined : ".vp-detail");
  useArrivals(value?.drafts, act);
  const drafts = value?.drafts;
  const rules = value?.voice.rules ?? [];
  const using = inUse(rules).length;
  const deleted = gone.use();
  // With the last rule deleted, its Undo is still there to press.
  const started = drafts !== undefined && drafts.length + rules.length + deleted.length > 0;
  // Opened on nothing in particular: the newest draft still to edit, else the rules. It stays there: deleting the last rule doesn't leave the rules, and its Undo.
  const [landing, setLanding] = useState<string>();
  const first = drafts?.filter((draft) => draft.state === "ready").at(-1)?.id ?? (rules.length + deleted.length === 0 || drafts?.some((draft) => draft.state === "writing") ? "drafts" : "rules");
  useEffect(() => {
    if (started) setLanding((now) => now ?? first);
  }, [started, first]);
  const here = at ?? landing ?? first;
  const tab: Tab = isTab(here) ? here : "drafts";
  const open = isTab(here) ? undefined : here;
  const onOpen = useCallback((id: string | undefined) => go(id ?? "drafts"), [go]);
  // A draft that arrives while the drafts are looked at, and none is open, opens itself.
  const states = useRef(new Map<string, string>());
  useEffect(() => {
    for (const { id, state } of drafts ?? []) {
      if (state === "ready" && states.current.get(id) === "writing" && here === "drafts") go(id);
      states.current.set(id, state);
    }
  }, [drafts, here, go]);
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
  const onStudy = useCallback((text: string) => askStudy(text), [askStudy]);
  const check = useCheck();
  const editing = drafts?.some((draft) => draft.id === open && draft.state === "ready") === true;
  // Until the first draft is here there is nothing to ask for next.
  const waiting = drafts !== undefined && drafts.length > 0 && drafts.every((draft) => draft.state === "writing" && draft.problem === null);
  const writers = mates?.filter((mate) => value?.voice.writers.includes(mate.id)) ?? [];
  /** The draft looked at now. */
  const looking = useRef<string | undefined>(undefined);
  useEffect(() => {
    looking.current = open;
    return () => void (looking.current = undefined);
  }, [open]);
  const askFor = useAskFor(act);
  /** Have a draft that never came written again, by the same teammate if they still follow the rules. */
  const again = async (draft: Line): Promise<string | undefined> => {
    const mate = writers.find((one) => one.name === draft.by) ?? writers[0];
    if (mate === undefined) return "Switch on a teammate under Rules first.";
    try {
      const id = await askFor(mate, draft.ask, using);
      if (id === undefined) return undefined;
      if (looking.current === draft.id) go(id);
      await act("remove", { id: draft.id });
      return undefined;
    } catch (error) {
      return `${mate.name} didn’t get that. ${errorText(error)}`;
    }
  };
  const ask = <AskFor act={act} at={here} writers={writers} loaded={mates !== undefined} rules={using} first={!started} quiet={editing} onAsked={go} />;
  const title = drafts === undefined ? "" : headline(drafts, rules, fresh);
  const heading = useRef<HTMLHeadingElement>(null);
  const state = drafts?.find((draft) => draft.id === open)?.state;
  useEffect(() => {
    // The editor closed and took the keyboard with it.
    if (state === "done" && lostFocus()) heading.current?.focus({ preventScroll: true });
  }, [state]);
  const edits = live?.id === open ? live?.edits : undefined;
  const opened = drafts?.find((draft) => draft.id === open);
  const detail = (draft: Line) => <Opened key={draft.id} draft={draft} act={act} onCount={onCount} onFinish={finish} onLearn={learn} onAgain={again} rules={rules} onRemoved={() => go("drafts")} />;
  return (
    <div className="vp-root" ref={wide ? undefined : top} data-wide={wide || undefined}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your drafts didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {drafts === undefined ? (
        failed === undefined ? <Loading label="Loading your drafts" /> : null
      ) : !started ? (
        <>
          <h2 className="vp-title">Have your teammates write the way you do</h2>
          <div className="vp-start">
            <div>
              <FromWriting onStudy={onStudy} />
              {ask}
            </div>
            <Sample />
          </div>
        </>
      ) : (
        <>
          <nav className="vp-tabs" aria-label="Voice Print">
            {(["rules", "check", "drafts"] as const).map((one) => (
              <button key={one} type="button" aria-current={tab === one ? "page" : undefined} onClick={() => go(one)}>
                {TABS[one]}
                {one === "rules" && rules.length > 0 ? <span>{rules.length}</span> : null}
              </button>
            ))}
          </nav>
          {tab === "check" ? (
            <Check rules={using} run={check} />
          ) : tab === "rules" ? (
            <>
              <Rules rules={rules} act={act} fresh={fresh} onStudy={onStudy} deleted={deleted} onDeleted={onDeleted}>
                {mates === undefined ? null : <Writers mates={mates} writers={value!.voice.writers} act={act} />}
              </Rules>
              <div className="vp-forget">
                <Sure ask="Delete all rules and drafts" yes="Delete all of it" onYes={() => {
                    gone.set([]);
                    for (const draft of drafts) unsaved.clear(draft.id);
                    void act("forget");
                  }} />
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
              {wide ? (
                <div className="vp-split">
                  <div>
                    {waiting ? null : ask}
                    <DraftList drafts={drafts} open={open} onOpen={onOpen} live={edits} />
                  </div>
                  {opened === undefined ? <p className="vp-hint">{drafts.length === 0 ? "Drafts you ask for show here, to edit." : "Pick a draft to see its edits."}</p> : <div className="vp-detail">{detail(opened)}</div>}
                </div>
              ) : (
                <>
                  <DraftList drafts={drafts} open={open} onOpen={onOpen} live={edits}>
                    {detail}
                  </DraftList>
                  {editing || waiting ? null : ask}
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

type Tab = "rules" | "check" | "drafts";
const isTab = (at: string): at is Tab => at === "rules" || at === "check" || at === "drafts";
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
