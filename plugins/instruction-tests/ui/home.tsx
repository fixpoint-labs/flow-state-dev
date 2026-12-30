/** A teammate's page: the change to test, its saved requests, and the changes tested before. */
import { useEffect, useRef, useState } from "react";
import { Button, Loading, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { type Actions, type Draft, draftKey, type Live, sameModel, type Teammate, useClock, useDraft, useUser } from "./api";
import { modelName } from "./models";
import { checkWords, type Kept, LONGEST, MOST, OUTCOME, ownOf, ROUNDS, sameVersion, type Saved, SIDES, stateOf, type Summary, type Verdict, VERDICT, type Version } from "./rules";
import { day, Pill } from "./result";

export function Home({ teammate, live, failed, retry, models, kept, actions, onRequest, onResult }: {
  teammate: Teammate;
  live: Live | undefined;
  failed?: string;
  retry: () => void;
  models: readonly string[];
  kept: Kept;
  actions: Actions;
  onRequest: (saved?: Saved) => void;
  onResult: (id: string) => void;
}) {
  const saved = kept.saved.filter((one) => one.worker === teammate.id);
  const runs = kept.runs.filter((one) => one.worker === teammate.id).sort((a, b) => b.at - a.at);
  return (
    <div className="it-home">
      {saved.length === 0 ? null : live === undefined ? failed === undefined ? <Loading /> : <Problem onRetry={retry}>{failed}</Problem> : <Change teammate={teammate} live={live} models={models} count={saved.length} actions={actions} onResult={onResult} />}
      <section className="it-section" data-part="requests" aria-labelledby="it-requests">
        <header>
          <h3 id="it-requests">
            Saved requests <span className="it-dim it-num">{saved.length === 0 ? "" : saved.length}</span>
          </h3>
          {saved.length === 0 || saved.length >= MOST.requests ? null : <Button onClick={() => onRequest()}>Add a request</Button>}
        </header>
        {saved.length === 0 ? (
          <div className="it-empty">
            <p>Save something you really ask {teammate.name}, and what a good answer must do. Then you can test a change against it.</p>
            <Button look="primary" onClick={() => onRequest()}>
              Add a request
            </Button>
            <p className="it-dim">Or press “Save as test” under any of {teammate.name}'s replies.</p>
          </div>
        ) : (
          <ul className="it-list">
            {saved.map((one) => (
              <li key={one.id}>
                <button type="button" onClick={() => onRequest(one)}>
                  <span className="it-request">{one.request}</span>
                  <span className="it-dim">{one.checks.map(checkWords).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {runs.length === 0 ? null : (
        <section className="it-section" aria-labelledby="it-tested">
          <header>
            <h3 id="it-tested">Tested changes</h3>
          </header>
          <ul className="it-list">
            {runs.map((one) => (
              <li key={one.id}>
                <button type="button" onClick={() => onResult(one.id)}>
                  <span className="it-request">{one.change}</span>
                  <span className="it-line">
                    <Counts run={one} />
                    <span className="it-dim">
                      {day(one.at)}
                      {one.outcome === null ? "" : `, ${OUTCOME[one.outcome]}`}
                    </span>
                  </span>
                  {one.broke.length === 0 || stateOf(one, Date.now()) !== "done" ? null : <span className="it-dim">Broke: {one.broke.join("; ")}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Counts({ run }: { run: Summary }) {
  const state = stateOf(run, useClock(run.landed < run.wanted && !run.stopped));
  if (state !== "done") return <Pill verdict="waiting">{state === "running" ? `${run.landed} of ${run.wanted} answers` : state === "stopped" ? "Stopped" : "Cut off"}</Pill>;
  if (run.silent === true) return <Pill verdict="unsure">No answers</Pill>;
  const said = (["worse", "better", "unsure", "close"] as const).filter((one) => run.counts[one] > 0);
  const words: Record<Verdict, string> = { worse: "worse", better: "better", unsure: "unclear", close: "too close", same: "same" };
  return said.length === 0 ? <Pill verdict="same">{VERDICT.same}</Pill> : said.map((one) => <Pill key={one} verdict={one}>{`${run.counts[one]} ${words[one]}`}</Pill>);
}

/** The change being written, and the one button that tests it. */
function Change({ teammate, live, models, count, actions, onResult }: { teammate: Teammate; live: Live; models: readonly string[]; count: number; actions: Actions; onResult: (id: string) => void }) {
  const user = useUser();
  const [draft, setDraft] = useDraft<Draft>(draftKey(user, teammate.id));
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  // Whether this is still on screen when a test has started: only then does its result open.
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const { fixed, version } = live;
  const own = ownOf(version, fixed);
  const words = draft?.words ?? own;
  const model = draft?.model ?? version.model;
  const changed: Version = { ...version, ...(model === version.model ? {} : { model, team: false }), ...(fixed ? { added: words } : { core: words }) };
  const same = sameVersion(version, changed);
  const stale = draft !== undefined && draft.base !== own && !same;
  const runs = version.team === true || models.some((one) => sameModel(one, version.model));
  const options = [version.model, ...models.filter((one) => !sameModel(one, version.model))];
  const set = (over: Partial<Draft>) => {
    setProblem(undefined);
    const next = { words, model: draft?.model, base: draft?.base ?? own, ...over };
    setDraft(next.words === own && (next.model ?? version.model) === version.model ? undefined : next);
  };
  const start = async () => {
    setBusy(true);
    const { id, problem: why } = await actions.test(teammate, live, changed);
    // The page may have been left, or another teammate picked, while it was sent.
    if (!here.current) return;
    setBusy(false);
    if (id === undefined) setProblem(why);
    else onResult(id);
  };
  const label = fixed ? "Additional instructions" : "Instructions";
  return (
    <section className="it-section" aria-labelledby="it-change">
      <header>
        <h3 id="it-change">Try a change</h3>
        {same ? null : (
          <Button look="quiet" onClick={() => setDraft(undefined)}>
            Undo my edits
          </Button>
        )}
      </header>
      {fixed && version.core !== "" ? (
        <details className="it-fold">
          <summary>
            Core instructions <span className="it-dim">can't be changed</span>
          </summary>
          <pre>{version.core}</pre>
        </details>
      ) : null}
      <div className="it-field-group">
        <label htmlFor="it-words">{label}</label>
        <textarea
          id="it-words"
          className="wsp-field"
          rows={Math.min(14, Math.max(4, Math.ceil(words.length / 80) + words.split("\n").length))}
          maxLength={LONGEST.instructions}
          value={words}
          placeholder={fixed ? `What ${teammate.name} should also do, after its core instructions` : `What ${teammate.name} does, and how`}
          onChange={(event) => set({ words: event.target.value })}
        />
      </div>
      {options.length < 2 ? <p className="it-dim">To compare models too, add another one under Settings.</p> : (
        <div className="it-field-group">
          <label htmlFor="it-model">Model</label>
          <select id="it-model" className="wsp-field" value={model} onChange={(event) => set({ model: event.target.value === version.model ? undefined : event.target.value })}>
            {options.map((one) => (
              <option key={one} value={one}>
                {modelName(one)}
                {one === version.model ? " (now)" : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      {stale ? <p className="wsp-note">{teammate.name}'s instructions were changed after you started this. Your text would replace them. “Undo my edits” starts from what {teammate.name} has now.</p> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {runs ? null : <Problem>{`${teammate.name} is on ${modelName(version.model)}, which is turned off in Settings or has no key.`}</Problem>}
      <div className="it-actions">
        <Button look="primary" disabled={same || busy || !runs} aria-describedby="it-test-hint" onClick={() => void start()}>
          {busy ? "Starting" : "Test this change"}
        </Button>
        <p className="it-hint" id="it-test-hint">
          {same ? "Write a change above to test it." : `${teammate.name} stays as it is until you apply the change.`}
        </p>
      </div>
      <p className="it-dim">
        A test writes {count * ROUNDS[0] * SIDES.length} to {count * ROUNDS[1] * SIDES.length} answers, without tools, files, memory or team instructions.
      </p>
    </section>
  );
}
