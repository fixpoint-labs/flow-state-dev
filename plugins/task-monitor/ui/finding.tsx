/** One look into a problem: what happened, where it went wrong, why, and what to do about it. */
import { useEffect, useState } from "react";
import { Announce, Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { AREAS, briefOf, type Case, CAUSES, CUT_OFF, type Fix, type Handed } from "./rules";
import { type About, type Taker, useActions, useAnalyst, useCoders, useHand, useInvestigate, useIssueKeeper, useNames, useRule } from "./api";

export const clock = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const second = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const SURE = { high: "Clear from the record", medium: "Likely", low: "A guess" } as const;

export const aboutOf = (one: Case): About => ({ id: one.id, area: one.area, note: one.note, sessionId: one.sessionId, worker: one.worker, turn: one.turn, taskId: one.taskId, title: one.title });

/** `onAsk` starts a message to the analyst about it, where the box for one is beside it. `onAsked` is told once the analyst was sent off to check it. */
export function FindingView({ one, fix, name, sample, refresh, onAsk, onAsked, openTask, openTeammate }: { one: Case; fix: Fix | undefined; name: string; sample: boolean; refresh: () => void; onAsk?: () => void; onAsked: () => void } & Pick<WorkstationLinks, "openTask" | "openTeammate">) {
  const run = useActions();
  const investigate = useInvestigate();
  const ask = useAnalyst();
  const rules = useRule();
  const [rule, setRule] = useState(one.finding?.rule ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [told, setTold] = useState("");
  useEffect(() => setRule(one.finding?.rule ?? ""), [one.finding?.rule]);
  const act = async (work: () => Promise<unknown>, done = "") => {
    setBusy(true);
    setProblem(undefined);
    try {
      await work();
      setTold(done);
      refresh();
    } catch (error) {
      setProblem(errorText(error));
      // A look that failed was recorded as such.
      refresh();
    } finally {
      setBusy(false);
    }
  };
  const cut = one.state === "looking" && Date.now() - one.since > CUT_OFF;

  if (one.state === "looking" && !cut)
    return (
      <p role="status" className="tkm-looking">
        <i aria-hidden="true" /> Reading what happened and {name}’s instructions. You can leave; it carries on.
      </p>
    );
  const { finding } = one;
  if (finding === null || cut)
    return (
      <div className="tkm-stack">
        {problem === undefined ? null : <Problem>{problem}</Problem>}
        <Problem onRetry={() => void act(() => investigate(aboutOf(one)))}>{cut ? "This look was cut off." : one.problem || "This look didn’t finish."}</Problem>
      </div>
    );
  return (
    <div className="tkm-finding">
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <p className="tkm-summary">{finding.summary}</p>
      <ol className="tkm-steps">
        {finding.steps.map((step, at) => (
          <li key={at} data-wrong={step.wrong || undefined}>
            <div className="tkm-step-head">
              <time dateTime={new Date(step.at).toISOString()}>{second(step.at)}</time>
              <strong>{step.who}</strong>
              {step.wrong ? <em>Where it went wrong</em> : null}
            </div>
            <blockquote>{step.quote}</blockquote>
            <p>{step.says}</p>
          </li>
        ))}
      </ol>
      <section className="tkm-cause">
        <h4>
          {CAUSES[finding.cause]} <span>{SURE[finding.sure]}</span>
        </h4>
        <p>{finding.why}</p>
      </section>
      {finding.rule === "" && fix === undefined ? null : (
        <section className="tkm-fix">
          <h4>{fix === undefined ? `A rule for ${name}` : `${name} follows this rule`}</h4>
          {fix === undefined ? (
            <>
              <textarea className="wsp-field" aria-label={`Rule for ${name}`} rows={3} maxLength={300} value={rule} disabled={busy || sample} onChange={(event) => setRule(event.target.value.replace(/[\r\n]+/g, " "))} />
              <div className="tkm-actions">
                <Button look="primary" disabled={busy || sample || rule.trim() === ""} onClick={() => void act(() => rules.save(one, rule.trim()), "Rule added.")}>
                  Add rule
                </Button>
                <span className="tkm-quiet">{sample ? "This is a sample, so nothing is saved." : `Joins ${name}’s standing rules. You can take it out again here.`}</span>
              </div>
            </>
          ) : (
            <>
              <blockquote>{fix.text}</blockquote>
              <div className="tkm-actions">
                <Button disabled={busy} onClick={() => void act(() => rules.remove(one, fix.text), "Rule removed.")}>
                  Remove rule
                </Button>
                <span className="tkm-quiet">Added {clock(fix.at)}</span>
              </div>
            </>
          )}
        </section>
      )}
      {finding.change === "" ? null : <Change one={one} sample={sample} busy={busy} act={act} openTask={openTask} />}
      {one.by === "analyst" || sample ? null : (
        <section className="tkm-fix">
          <h4>Want it checked against the code?</h4>
          <div className="tkm-actions">
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await ask(one);
                  onAsked();
                })
              }
            >
              Check the code
            </Button>
            <span className="tkm-quiet">Session Analyst reads the whole conversation, {name}’s instructions and the app’s code, and can say what to change.</span>
          </div>
        </section>
      )}
      <div className="tkm-actions">
        {sample || onAsk === undefined ? null : <Button onClick={onAsk}>Ask about it</Button>}
        <Button
          onClick={() =>
            void act(async () => {
              if (navigator.clipboard === undefined) throw new Error("This page can’t copy here. Open Workstation on this machine or over HTTPS.");
              await navigator.clipboard.writeText(briefOf(one, name));
            }, "Copied.")
          }
        >
          Copy as a brief
        </Button>
        {sample ? null : one.taskId === "" ? <Button onClick={() => openTeammate(one.worker)}>Open {name}</Button> : <Button onClick={() => openTask({ sessionId: one.sessionId, taskId: one.taskId })}>Open the task</Button>}
        {sample ? null : (
          <>
            <Button disabled={busy} onClick={() => void act(() => run("settle", { id: one.id, settled: !one.settled }))}>
              {one.settled ? "Reopen" : "Mark as dealt with"}
            </Button>
            {one.by === "analyst" ? null : (
              <Button look="quiet" disabled={busy} onClick={() => void act(() => investigate(aboutOf(one)))}>
                Look again
              </Button>
            )}
            <Button look="quiet" disabled={busy} onClick={() => void act(() => run("removeCase", { id: one.id }))}>
              Delete
            </Button>
          </>
        )}
        <span className="tkm-quiet" aria-hidden="true">
          {told}
        </span>
        <Announce>{told}</Announce>
      </div>
      <p className="tkm-quiet">
        {one.area === "other" ? "Something else" : AREAS[one.area].title}. The quotes are the record’s own words. The explanation is a model’s.
      </p>
    </div>
  );
}

/** What to change in the app, and who can be asked to log it or do it. Each is one press, and shown first is all that is sent beside the steps above. */
function Change({ one, sample, busy, act, openTask }: { one: Case; sample: boolean; busy: boolean; act: (work: () => Promise<unknown>, done?: string) => Promise<void> } & Pick<WorkstationLinks, "openTask">) {
  const { change, files } = one.finding!;
  const names = useNames();
  const coders = useCoders();
  const keeper = useIssueKeeper();
  const hand = useHand();
  const [picked, setPicked] = useState<string>();
  const coder = coders?.find((each) => each.id === picked) ?? coders?.[0];
  const last = (kind: Handed["kind"]) => one.handed.filter((each) => each.kind === kind).at(-1);
  const give = (kind: Handed["kind"], to: Taker) => void act(() => hand(one, kind, to), kind === "issue" ? `Asked ${to.name} to log it.` : `${to.name} is making the fix.`);
  const [issue, fix] = [last("issue"), last("fix")];
  return (
    <section className="tkm-fix">
      <h4>What to change</h4>
      <p>{change}</p>
      {files.length === 0 ? null : (
        <ul className="tkm-files" aria-label="Files it is about">
          {files.map((file) => (
            <li key={file}>
              <code>{file}</code>
            </li>
          ))}
        </ul>
      )}
      {[issue, fix].map((each) =>
        each === undefined ? null : (
          <p key={each.kind} className="tkm-handed">
            <span>{each.kind === "issue" ? `${names(each.to)} was asked to log it, ${clock(each.at)}.` : `${names(each.to)} was given the fix, ${clock(each.at)}.`}</span>
            <Button look="quiet" onClick={() => openTask({ sessionId: each.sessionId, taskId: each.taskId })}>
              Open the task
            </Button>
          </p>
        ),
      )}
      {sample ? null : (
        <div className="tkm-actions">
          {coder === undefined || files.length === 0 ? null : (
            <Button look="primary" disabled={busy} onClick={() => give("fix", coder)}>
              {fix === undefined ? "Make the fix" : "Make the fix again"}
            </Button>
          )}
          {keeper === undefined ? null : (
            <Button disabled={busy} onClick={() => give("issue", keeper)}>
              {issue === undefined ? "Log an issue" : "Log it again"}
            </Button>
          )}
          {coder === undefined || files.length === 0 || coders!.length < 2 ? null : (
            <select className="wsp-field tkm-coder" aria-label="Who makes the fix" value={coder.id} disabled={busy} onChange={(event) => setPicked(event.target.value)}>
              {coders!.map((each) => (
                <option key={each.id} value={each.id}>
                  {each.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {sample || (files.length > 0 && coder === undefined && keeper === undefined) ? null : (
        <p className="tkm-quiet">
          {files.length === 0 ? "Nobody looked at the code yet, so there is no fix to make. " : coder === undefined ? "" : `The fix goes on a branch on this computer, for you to look at. `}
          {keeper === undefined ? "" : `The issue goes to ${keeper.service}, through ${keeper.name}.`}
        </p>
      )}
    </section>
  );
}
