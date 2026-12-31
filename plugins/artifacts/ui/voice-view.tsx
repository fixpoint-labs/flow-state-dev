/** How the user writes, on screen: learning from an edit, and the page with every rule. */
import { useState, type ReactNode } from "react";
import { Button, Loading, Problem, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useNames, useVoice } from "./api";
import { useEscape } from "./bits";
import { words } from "./compare";
import { VOICE_LIMITS, WRITERS, type Rule } from "./voice";

/** In the address in place of an artifact's id. */
export const VOICE = "voice";

function useRules() {
  const act = useAct();
  const { voice, failed, refresh } = useVoice();
  const [problem, setProblem] = useState<string>();
  const run = async (action: string, input: Record<string, unknown>) => {
    setProblem(undefined);
    try {
      await act(action, input);
      refresh();
      return true;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    }
  };
  return { voice, failed, refresh, problem, run };
}
type Rules = ReturnType<typeof useRules>;

/** One rule with what it was learned from. One that waits asks for a yes. */
function RuleCard({ rule, run }: { rule: Rule; run: Rules["run"] }) {
  const [text, setText] = useState<string>();
  useEscape(text !== undefined, () => setText(undefined));
  const [quote] = rule.quotes;
  return (
    <li aria-label={rule.text}>
      {text === undefined ? (
        <strong>{rule.text}</strong>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run("agreeRule", { id: rule.id, text }).then((done) => done && setText(undefined));
          }}
        >
          <textarea className="wsp-field" rows={2} aria-label="The rule" value={text} maxLength={VOICE_LIMITS.rule} autoFocus onChange={(event) => setText(event.target.value.replace(/\n/g, " "))} />
          <div className="af-strip">
            <Button type="submit" disabled={text.trim() === ""}>
              {rule.on ? "Save" : "Save and use it"}
            </Button>
            <Button look="quiet" onClick={() => setText(undefined)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {quote === undefined ? null : (
        <div className="af-diff">
          <span className="af-quiet">{rule.quotes.length === 1 ? "You changed:" : `You changed, and ${rule.quotes.length - 1} more like it:`}</span>
          <p>{words(quote.before, quote.after).map(({ is, text: part }, at) => (is === "gone" ? <del key={at}>{part}</del> : is === "new" ? <ins key={at}>{part}</ins> : <span key={at}>{part}</span>))}</p>
        </div>
      )}
      {text !== undefined ? null : (
        <div className="af-strip">
          {rule.on ? null : <Button onClick={() => void run("agreeRule", { id: rule.id })}>Use it</Button>}
          <Button look="quiet" onClick={() => setText(rule.text)}>
            Edit
          </Button>
          <Button look="quiet" onClick={() => void run("dropRule", { id: rule.id })}>
            {rule.on ? "Delete" : "No"}
          </Button>
        </div>
      )}
    </li>
  );
}

/** After the user saved their own changes over a teammate's version: learn from them, if they want to. */
export function LearnFrom({ artifact, version, onOpen, onClose }: { artifact: string; version: number; onOpen?: () => void; onClose: () => void }) {
  const act = useAct();
  const { voice, refresh, problem, run } = useRules();
  const [state, setState] = useState<{ is: "idle" | "reading" } | { is: "failed"; said: string } | { is: "done"; added: readonly string[]; left: number }>({ is: "idle" });
  const learn = async () => {
    setState({ is: "reading" });
    try {
      const { added = [], left = 0 } = await act("learnFromEdit", { artifact, version });
      refresh();
      setState({ is: "done", added, left });
    } catch (error) {
      setState({ is: "failed", said: errorText(error) });
    }
  };
  const close = (
    <Button look="quiet" onClick={onClose}>
      {state.is === "done" ? "Close" : "Not now"}
    </Button>
  );
  const rules = state.is === "done" ? (voice?.rules ?? []).filter((rule) => state.added.includes(rule.id)) : [];
  return (
    <section className="af-comments af-learn" aria-label="How you write">
      <h3>How you write</h3>
      {state.is === "done" ? (
        <>
          <p className="af-quiet" role="status">
            {state.added.length === 0 ? "These edits show no new habit." : "Nobody follows one of these until you say yes."}
            {state.left === 0 ? "" : ` There was no room for ${state.left} more: you have ${VOICE_LIMITS.rules} rules.`}
          </p>
          <ul>{rules.map((rule) => <RuleCard key={rule.id} rule={rule} run={run} />)}</ul>
        </>
      ) : (
        <p>You changed a teammate’s words. Maker can learn from that, so the next document needs less editing.</p>
      )}
      {state.is === "failed" ? <Problem>{state.said}</Problem> : problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="af-strip">
        {state.is === "done" ? null : (
          <Button disabled={state.is === "reading"} onClick={() => void learn()}>
            {state.is === "reading" ? "Reading your edits" : state.is === "failed" ? "Try again" : "Learn from my edits"}
          </Button>
        )}
        {state.is === "done" && onOpen !== undefined ? <Button onClick={onOpen}>See all rules</Button> : null}
        {close}
      </div>
    </section>
  );
}

/** What there is, on the page of everything kept. */
export function VoiceLine({ onOpen }: { onOpen: () => void }) {
  const { voice } = useVoice();
  if (voice === undefined) return null;
  const on = voice.rules.filter((rule) => rule.on).length;
  const waiting = voice.rules.length - on;
  return (
    <section aria-labelledby="af-voice">
      <h3 id="af-voice">How you write</h3>
      <div className="af-bar">
        <span className="af-quiet">
          {voice.rules.length === 0
            ? "Change a document by hand, and Maker can learn from what you changed."
            : [on === 0 ? "" : `${on} ${on === 1 ? "rule" : "rules"} in use.`, waiting === 0 ? "" : `${waiting} ${waiting === 1 ? "waits" : "wait"} for your yes.`].join(" ").trim()}
        </span>
        <Button onClick={onOpen}>{voice.rules.length === 0 ? "Write a rule" : "See the rules"}</Button>
      </div>
    </section>
  );
}

export function VoiceView({ back }: { back: ReactNode }) {
  const { voice, failed, refresh, problem, run } = useRules();
  const names = useNames();
  const [text, setText] = useState("");
  const list = (rules: readonly Rule[]) => <ul>{rules.map((rule) => <RuleCard key={rule.id} rule={rule} run={run} />)}</ul>;
  const waiting = voice?.rules.filter((rule) => !rule.on) ?? [];
  const on = voice?.rules.filter((rule) => rule.on) ?? [];
  return (
    <>
      {back}
      <div className="af-comments af-voice">
        <h2>How you write</h2>
        <p className="af-quiet">
          {WRITERS.map(names).join(" and ")} follow these rules in documents, emails and posts they write for you. New ones come from what you change by hand in a teammate’s document.
        </p>
        {voice === undefined ? failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem> : null}
        {problem === undefined ? null : <Problem>{problem}</Problem>}
        {waiting.length === 0 ? null : (
          <section aria-labelledby="af-waiting">
            <h3 id="af-waiting">Waiting for your yes</h3>
            {list(waiting)}
          </section>
        )}
        {on.length === 0 ? null : (
          <section aria-labelledby="af-on">
            <h3 id="af-on">In use</h3>
            {list(on)}
          </section>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run("addRules", { text }).then((done) => done && setText(""));
          }}
        >
          <label htmlFor="af-rule">Add your own, one a line</label>
          <textarea id="af-rule" className="wsp-field" rows={2} value={text} placeholder="No exclamation marks" onChange={(event) => setText(event.target.value)} />
          <div className="af-strip">
            <Button type="submit" disabled={text.trim() === ""}>
              Add
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
