/** One tested change: what got worse, the evidence for it, and what to do with it. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type Actions, type Live, useClock, useTested } from "./api";
import { modelName } from "./models";
import { type Answer, type Call, checkWords, countsOf, diff, failures, headline, markdown, missing, moved, ownOf, progress, resultOf, type Run, sameVersion, SIDES, stateOf, stillMissed, summaryOf, tally, type Tested, VERDICT, type Verdict, verdictOf, worstFirst } from "./rules";
import { Announce, Button, Loading, Problem, Sure } from "./shared/parts";
import { Words } from "./words";

export function Result({ id, worker, live, onEdit, ...rest }: { id: string; /** Whose page this is: not the result's own teammate once that one left. */ worker: string; live: Live | undefined; actions: Actions; toTop: () => void; onClose: () => void; onEdit: (run: Run) => void }) {
  const { run, failed, refresh } = useTested(id);
  if (run === undefined) return failed === undefined ? <Loading label="Reading the result" /> : <Problem onRetry={refresh}>{failed}</Problem>;
  if (run === null)
    return (
      <div className="it-stack">
        <p>This result was deleted.</p>
        <Button className="it-start" onClick={rest.onClose}>
          Back
        </Button>
      </div>
    );
  return <Shown run={run} failed={failed} here={run.worker === worker} live={run.worker === worker ? live : undefined} refresh={refresh} onEdit={() => onEdit(run)} {...rest} />;
}

function Shown({ run, failed, here, live, actions, refresh, toTop, onClose, onEdit }: { run: Run; failed?: string; here: boolean; live: Live | undefined; actions: Actions; toTop: () => void; refresh: () => void; onClose: () => void; onEdit: () => void }) {
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const { landed, wanted } = progress(run);
  const state = stateOf(summaryOf(run), useClock(landed < wanted && !run.stopped));
  const counts = countsOf(run);
  const act = async (make: () => Promise<string | undefined>) => {
    setBusy(true);
    setProblem(await make());
    setBusy(false);
    refresh();
  };
  // What was pressed goes away when the test starts, ends or is applied, and the headline is what's new.
  useEffect(() => {
    title.current?.focus();
    toTop();
  }, [state, run.outcome, toTop]);
  const failing = failures(run);
  const sure = counts.worse + counts.close + counts.unsure === 0 && failing === 0;
  const doubtful = counts.close + counts.unsure;
  const inUse = live !== undefined && sameVersion(live.version, run.changed);
  const moved = live !== undefined && !inUse && !sameVersion(live.version, run.now);
  const words = state === "done" ? headline(counts) : state === "running" ? "Writing the answers" : state === "stopped" ? "You stopped this test" : "This test was cut off";
  const more = (label: string) => (
    <Button look="primary" disabled={busy} onClick={() => void act(() => actions.resume(run.id))}>
      {label}
    </Button>
  );
  return (
    <div className="it-stack" data-state={state}>
      <div className="it-head">
        <Button look="quiet" className="it-back" onClick={onClose}>
          ← {run.name}
        </Button>
        <h2 ref={title} tabIndex={-1}>
          {words}
        </h2>
        <Standing run={run} inUse={inUse} running={state !== "done"} />
      </div>
      {failed === undefined ? null : <Problem onRetry={refresh}>{failed}</Problem>}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {state === "done" ? null : (
        <div className="it-progress">
          <progress value={landed} max={wanted} aria-label="Answers written" />
          <span className="it-num">
            {landed} of {wanted} answers
          </span>
          {state === "running" ? (
            <Button disabled={busy} onClick={() => void act(() => actions.stop(run.id))}>
              Stop
            </Button>
          ) : (
            more("Finish it")
          )}
          {state === "running" ? <p className="it-dim">You can close this. It goes on without you. Where the two versions differ, each answers three more times.</p> : null}
        </div>
      )}
      {state === "done" && failing > 0 ? (
        <div className="it-note" data-tone="problem">
          <span>{failing === 1 ? "One answer failed" : `${failing} answers failed`}: {whyFailed(run)}</span>
          {more("Try those again")}
        </div>
      ) : null}
      {state === "done" ? (
        <>
          <Announce>{headline(counts)}</Announce>
          {moved && run.outcome === null ? <p className="it-note">{run.name} was changed since this test. Edit the change to test it on what {run.name} has now.</p> : null}
          {here ? null : <p className="it-note">{run.name} isn't on your team any more.</p>}
          {doubtful === 0 || run.outcome !== null ? null : <p className="it-note">{doubtful === 1 ? "One request is too close to call or unclear. Read its answers" : `${doubtful} requests are too close to call or unclear. Read their answers`} before you apply this.</p>}
          <div className="it-actions">
            {inUse ? (
              <Button disabled={busy} onClick={() => void act(() => actions.put(run, "undone"))}>
                Put the old version back
              </Button>
            ) : !here ? null : (
              <>
                <Button look={sure && !moved ? "primary" : undefined} disabled={busy || moved || live === undefined} onClick={() => void act(() => actions.put(run, "applied"))}>
                  Apply to {run.name}
                </Button>
                <Button look={counts.worse > 0 || moved ? "primary" : undefined} disabled={busy} onClick={onEdit}>
                  Edit the change
                </Button>
                {run.outcome === null ? (
                  <Button disabled={busy} onClick={() => void act(() => actions.drop(run))}>
                    Don't use it
                  </Button>
                ) : null}
              </>
            )}
            <Copy run={run} />
          </div>
        </>
      ) : null}
      <Change run={run} />
      <Tests run={run} onCall={(test, call) => void act(() => actions.call(run.id, test, call))} busy={busy} />
      {state === "running" ? null : (
        <Sure
          busy={busy}
          onSure={async () => {
            const why = await actions.forget(run.id);
            if (why === undefined) onClose();
            else setProblem(why);
          }}
        >
          Delete this result
        </Sure>
      )}
    </div>
  );
}

const whyFailed = (run: Run): string => {
  const why = run.tests.flatMap((test) => [...test.now, ...test.changed]).find((one) => one.text === null)?.why;
  return why === undefined || why === null ? "the judge didn't reply." : /[.!?]$/.test(why) ? why : `${why}.`;
};

function Standing({ run, inUse, running }: { run: Run; inUse: boolean; running: boolean }) {
  const words = inUse ? `${run.name} uses this now.` : run.outcome === "applied" ? "Applied, and changed again since." : run.outcome === "dropped" ? "You chose not to use this change." : run.outcome === "undone" ? "You put the old version back." : undefined;
  return (
    <p className="it-dim">
      {running ? "Started" : "Tested"} {day(run.at)}
      {words === undefined ? "" : `. ${words}`}
    </p>
  );
}
export const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });

function Copy({ run }: { run: Run }) {
  const [said, setSaid] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown(run));
      setSaid("Copied");
    } catch {
      // No clipboard over plain HTTP, or it was refused: a file has the same words.
      const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([markdown(run)], { type: "text/markdown" })), download: "instruction-test.md" });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1_000);
      setSaid("Saved as a file");
    }
    setTimeout(() => setSaid(undefined), 2_500);
  };
  return (
    <Button look="quiet" className="it-end" onClick={() => void copy()}>
      <span role="status">{said ?? "Copy result"}</span>
    </Button>
  );
}

/** What was changed, as words taken out and put in. Paragraphs that stayed as they were are left out. */
export function Change({ run }: { run: Run }) {
  const pieces = diff(ownOf(run.now, run.fixed), ownOf(run.changed, run.fixed));
  const lines: ReactNode[][] = [[]];
  const touched = [false];
  pieces.forEach((piece, at) =>
    piece.text.split("\n").forEach((part, row) => {
      if (row > 0) {
        lines.push([]);
        touched.push(false);
      }
      if (piece.how !== "same") touched[touched.length - 1] = true;
      if (part !== "") lines.at(-1)!.push(piece.how === "out" ? <del key={`${at}.${row}`}>{part}</del> : piece.how === "in" ? <ins key={`${at}.${row}`}>{part}</ins> : part);
    }),
  );
  const model = run.now.model !== run.changed.model;
  const words = touched.includes(true);
  return (
    <section className="it-change" aria-label="The change">
      <span className="it-label">The change</span>
      {words ? (
        <div className="it-diff">
          {lines.map((line, at) => (touched[at] && line.length > 0 ? <p key={at}>{line}</p> : touched[at - 1] && !touched[at] && lines.slice(at).some((_, rest) => touched[at + rest]) ? <p key={at} className="it-dim">…</p> : null))}
        </div>
      ) : null}
      {model ? (
        <p>
          <del>{modelName(run.now.model)}</del> <ins>{modelName(run.changed.model)}</ins>
        </p>
      ) : null}
      {model && words ? <p className="it-dim">Both the words and the model changed, so a result can't say which of the two did it.</p> : null}
    </section>
  );
}

/** Every request, worst first. The first that moved is open. */
export function Tests({ run, onCall, busy, sample }: { run: Run; onCall: (test: string, call: Call | null) => void; busy?: boolean; sample?: boolean }) {
  const waiting = new Set(missing(run).map((job) => job.test));
  const order = [...worstFirst(run.tests.filter((test) => !waiting.has(test.id))), ...run.tests.filter((test) => waiting.has(test.id))];
  const first = order.find((test) => !waiting.has(test.id) && resultOf(test) !== "same")?.id;
  const [open, setOpen] = useState<string | null>();
  // While answers land nothing opens by itself; once done, the first that moved does.
  const shown = open === undefined ? (waiting.size === 0 ? first : undefined) : open;
  return (
    <ul className="it-tests" aria-label="Requests, worst first">
      {order.map((test) => (
        <TestRow key={test.id} test={test} judge={run.judge} waiting={waiting.has(test.id)} open={shown === test.id} onOpen={() => setOpen(shown === test.id ? null : test.id)} onCall={(call) => onCall(test.id, call)} busy={busy} sample={sample} />
      ))}
    </ul>
  );
}

export function Pill({ verdict, children }: { verdict: Verdict | "waiting"; children?: ReactNode }) {
  return (
    <span className="it-pill" data-verdict={verdict}>
      {children ?? (verdict === "waiting" ? "Waiting" : VERDICT[verdict])}
    </span>
  );
}

function TestRow({ test, judge, waiting, open, onOpen, onCall, busy, sample }: { test: Tested; judge: string; waiting: boolean; open: boolean; onOpen: () => void; onCall: (call: Call | null) => void; busy?: boolean; sample?: boolean }) {
  const body = useId();
  const result = resultOf(test);
  const missed = result === "same" ? stillMissed(test) : [];
  return (
    <li className="it-test" data-open={open || undefined}>
      <button type="button" className="it-test-head" aria-expanded={open} aria-controls={body} onClick={onOpen}>
        <Pill verdict={waiting ? "waiting" : result} />
        <span className="it-test-words">
          <span className="it-request">{test.request}</span>
          {test.call !== null ? <span className="it-dim">Your call. The checks said: {VERDICT[verdictOf(test)].toLowerCase()}.</span> : missed.length > 0 && !waiting ? <span className="it-dim">Both versions miss: {missed.join("; ")}</span> : null}
        </span>
        <span className="it-chevron" aria-hidden />
      </button>
      <div id={body} hidden={!open}>
        {open ? <Evidence test={test} judge={judge} onCall={waiting ? undefined : onCall} busy={busy} sample={sample} /> : null}
      </div>
    </li>
  );
}

const TITLES = { now: "Now", changed: "With the change" } as const;
function Evidence({ test, judge, onCall, busy, sample }: { test: Tested; judge: string; onCall?: (call: Call | null) => void; busy?: boolean; sample?: boolean }) {
  const ns = [...new Set([...test.now, ...test.changed].map((one) => one.n))].sort((a, b) => a - b);
  // The first pair that shows the difference, not merely the first pair.
  const telling = ns.find((n) => test.checks.some((_, at) => ["worse", "better"].includes(moved(test, at)) && pick(test.now, n)?.marks[at]?.met !== pick(test.changed, n)?.marks[at]?.met));
  const [chosen, setChosen] = useState<number>();
  const n = chosen ?? telling ?? ns[0];
  const judged = test.checks.some((check) => check.kind === "judged");
  return (
    <div className="it-evidence">
      <table className="it-table">
        <caption>How many answers passed each check</caption>
        <thead>
          <tr>
            <th scope="col">Check</th>
            <th scope="col">Now</th>
            <th scope="col">With the change</th>
          </tr>
        </thead>
        <tbody>
          {test.checks.map((check, at) => (
            <tr key={check.id} data-verdict={moved(test, at)}>
              <th scope="row">
                {checkWords(check)}
                {check.kind === "judged" ? <span className="it-dim"> decided by a model</span> : null}
              </th>
              <td className="it-num" data-side="Now">{score(test.now, at)}</td>
              <td className="it-num" data-side="With the change">{score(test.changed, at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {n === undefined ? null : (
        <>
          <div className="it-tabs" role="group" aria-label="Which pair of answers">
            <span className="it-dim">Answers</span>
            {ns.map((one) => (
              <button key={one} type="button" aria-pressed={one === n} aria-label={`Pair ${one + 1}`} onClick={() => setChosen(one)}>
                {one + 1}
              </button>
            ))}
          </div>
          <div className="it-pair">
            {SIDES.map((side) => (
              <AnswerCard key={side} title={TITLES[side]} answer={pick(test[side], n)} test={test} />
            ))}
          </div>
        </>
      )}
      {test.material === "" ? null : (
        <details className="it-fold">
          <summary>The facts both were given</summary>
          <pre>{test.material}</pre>
        </details>
      )}
      {judged ? <p className="it-dim it-small">{sample ? "In this sample, the answers and what the model decided were written beforehand." : `${modelName(judge)} decided, one answer at a time, without knowing which version wrote it.`}</p> : null}
      {onCall === undefined ? null : (
        <div className="it-call" role="group" aria-label="Your call">
          <span className="it-dim">Disagree? Your call counts instead:</span>
          {(["better", "same", "worse"] as const).map((one) => (
            <button key={one} type="button" aria-pressed={test.call === one} disabled={busy} onClick={() => onCall(test.call === one ? null : one)}>
              {{ better: "Better", same: "The same", worse: "Worse" }[one]}
            </button>
          ))}
          {test.call === null ? null : (
            <Button look="quiet" disabled={busy} onClick={() => onCall(null)}>
              Use the checks
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
const pick = (answers: readonly Answer[], n: number) => answers.find((one) => one.n === n);
const score = (answers: readonly Answer[], check: number): string => {
  const { met, of } = tally(answers, check);
  const unsure = answers.length - of;
  return `${met} of ${of}${unsure === 0 ? "" : `, ${unsure} undecided`}`;
};

function AnswerCard({ title, answer, test }: { title: string; answer: Answer | undefined; test: Tested }) {
  return (
    <article className="it-answer" aria-label={title}>
      <header>
        <b>{title}</b>
        {answer === undefined || answer.text === null ? null : <span className="it-dim it-num">{answer.words} words</span>}
      </header>
      {answer === undefined ? (
        <p className="it-dim">Not written yet.</p>
      ) : answer.text === null ? (
        <p className="it-dim">No answer. {answer.why}</p>
      ) : (
        <>
          <div className="it-scroll" tabIndex={0} role="group" aria-label={`${title}: the answer`}>
            <Words>{answer.text}</Words>
          </div>
          <ul className="it-marks">
            {test.checks.map((check, at) => {
              const mark = answer.marks[at];
              const met = mark?.met ?? null;
              return (
                <li key={check.id} data-met={met ?? "unknown"}>
                  <span className="it-hidden">{met === null ? "Couldn't tell: " : met ? "Passes: " : "Fails: "}</span>
                  <span>
                    {checkWords(check)}
                    {mark?.quote ? <q>{mark.quote}</q> : mark?.why ? <span className="it-dim"> {mark.why}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </article>
  );
}
