/** One look into a problem: what happened, where it went wrong, why, and what to do about it. */
import { useEffect, useState } from "react";
import { Announce, Button, Problem, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { AREAS, briefOf, type Case, CAUSES, CUT_OFF, type Fix } from "./rules";
import { type About, useActions, useInvestigate, useRule } from "./api";

export const clock = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const second = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const SURE = { high: "Clear from the record", medium: "Likely", low: "A guess" } as const;

export const aboutOf = (one: Case): About => ({ id: one.id, area: one.area, note: one.note, sessionId: one.sessionId, worker: one.worker, turn: one.turn, taskId: one.taskId, title: one.title });

export function FindingView({ one, fix, name, sample, refresh, openTask, openTeammate }: { one: Case; fix: Fix | undefined; name: string; sample: boolean; refresh: () => void } & Pick<WorkstationLinks, "openTask" | "openTeammate">) {
  const run = useActions();
  const investigate = useInvestigate();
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
      {finding.change === "" ? null : (
        <section className="tkm-fix">
          <h4>What to change in Workstation</h4>
          <p>{finding.change}</p>
        </section>
      )}
      <div className="tkm-actions">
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
            <Button look="quiet" disabled={busy} onClick={() => void act(() => investigate(aboutOf(one)))}>
              Look again
            </Button>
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
