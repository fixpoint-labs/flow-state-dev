/** One run: its steps in order, the one it is at open, with what has to be decided. */
import { useEffect, useRef, useState } from "react";
import type { Held } from "./api";
import { useInbox, useNow } from "./api";
import { canReopen, currentOf, dayOf, type Entry, learned, overruled, phaseOf, type Phase, pressing, type Run, sentBack, type Step, tookAll, tookOf } from "./rules";
import { Announce, Button, Problem } from "./shared/parts";
import { errorText } from "./shared/calls";
import { type Links, usePageClient } from "./shared/page";
import { Prose } from "./prose";
import { answerWait, type Wait, waitsOf } from "./work";
import { dueWords, long, moment, pressWords, runMarkdown, standing, waited, whoOf } from "./words";
import { Copy } from "./copy";

interface At {
  readonly held: Held;
  readonly step: Step;
  readonly entry: Entry;
  readonly at: number;
  readonly now: number;
  readonly links: Links;
  /** The other runs of this runbook. */
  readonly others: readonly Run[];
}

export function RunScreen({ held, last, others, links }: { held: Held; /** The finished run before this one. */ last: Run | undefined; others: readonly Run[]; links: Links }) {
  const { run, problem } = held;
  const now = useNow();
  const [stopping, setStopping] = useState<boolean>();
  const root = useRef<HTMLOListElement>(null);
  const head = useRef<HTMLParagraphElement>(null);
  // What was pressed is often gone afterwards. The keyboard then goes to the step that is open now, or to how the run ended.
  useEffect(() => {
    if (run.version > 1 && document.activeElement === document.body) (root.current?.querySelector<HTMLElement>("[aria-current] .rb-step-line") ?? head.current)?.focus({ preventScroll: true });
  }, [run.version]);
  const took = tookAll(run, now);
  const at = currentOf(run);
  const press = pressing(run, dayOf(now));
  return (
    <>
      <header className="rb-run-head">
        <p ref={head} tabIndex={-1} className="rb-standing" data-yours={at !== -1 && ["yours", "decide", "failed", "stuck"].includes(phaseOf(run, at, now)) ? true : undefined} data-done={run.ended?.how === "done" || undefined}>
          {standing(run, now)}
        </p>
        <p className="rb-aside">
          Started {moment(run.startedAt)}.{run.ended === null || waited(took) === "" ? "" : ` It took ${long(took.all)}, ${waited(took)}.`}
          {run.ended?.how === "stopped" && run.ended.why !== "" ? ` Stopped because: ${run.ended.why}` : ""}
        </p>
        {/* The open step says it itself. */}
        {press === undefined || press.at === at ? null : <p className="rb-due">{pressWords(run, dayOf(now))}.</p>}
      </header>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <ol className="rb-steps" ref={root}>
        {run.steps.map((step, i) => {
          const before = last === undefined ? undefined : last.entries.findIndex((one) => one.step === step.id);
          return <StepPart key={step.id} held={held} step={step} entry={run.entries[i]!} at={i} now={now} links={links} others={others} before={last === undefined || before === undefined || before === -1 || last.entries[before]!.done === null ? undefined : tookOf(last, before, now)?.all} />;
        })}
      </ol>
      <div className="rb-actions">
        <Copy text={() => runMarkdown(run, now)}>Copy the record</Copy>
        {run.ended === null && !stopping ? (
          <Button look="quiet" autoFocus={stopping === false} onClick={() => setStopping(true)}>
            Stop this run
          </Button>
        ) : null}
      </div>
      {stopping && run.ended === null ? (
        <Say
          label="Why are you stopping it?"
          hint="Optional. It stays in the record. A stopped run can’t go on, so start a new one if you need to."
          send="Stop the run"
          danger
          optional
          busy={held.busy}
          onSend={(why) => held.act({ do: "stop", why })}
          onCancel={() => setStopping(false)}
        />
      ) : null}
      <Announce>{standing(run, now)}</Announce>
    </>
  );
}

const MARK: Partial<Record<Phase, string>> = { done: "✓", left: "–" };
function StepPart({ before, ...props }: At & { before: number | undefined }) {
  const { held, step, entry, at, now } = props;
  const [shown, setShown] = useState(false);
  const phase = phaseOf(held.run, at, now);
  const took = tookOf(held.run, at, now);
  const here = !["done", "locked", "left"].includes(phase);
  const words = [
    whoOf(step, entry),
    overruled(step, entry) === undefined ? "" : "approved without its proof",
    phase === "done" && took !== undefined ? long(took.all) : "",
    phase === "done" && took !== undefined && took.back > 0 ? `sent back ${took.back === 1 ? "once" : `${took.back} times`}` : "",
    phase === "locked" && step.approval ? "then your approval" : "",
    here && took !== undefined ? `open for ${long(took.all)}` : "",
    before !== undefined && phase !== "left" ? `last time ${long(before)}` : "",
  ];
  const due = entry.due === null || phase === "left" ? "" : phase !== "done" ? dueWords(entry.due, dayOf(now)) : dayOf(entry.done!.at) > entry.due ? "done late" : "";
  const open = here || shown;
  const line = (
    <>
      <strong>{step.title}</strong>
      <small>
        {words.filter(Boolean).join(" · ")}
        {due === "" ? null : <span data-late={(phase !== "done" && entry.due! <= dayOf(now)) || undefined}> · {due}</span>}
      </small>
    </>
  );
  return (
    <li data-phase={phase} aria-current={here ? "step" : undefined}>
      <span className="rb-mark" aria-hidden="true">
        {MARK[phase] ?? at + 1}
      </span>
      <div className="rb-step">
        {here ? (
          <div className="rb-step-line" tabIndex={-1}>{line}</div>
        ) : (
          <button type="button" className="rb-step-line" aria-expanded={shown} onClick={() => setShown(!shown)}>
            {line}
            <span className="rb-hidden">{phase === "done" ? "Done" : phase === "locked" ? "Not yet open" : "Not done"}</span>
          </button>
        )}
        {open ? (
          <div className="rb-step-body">
            {step.how === "" ? null : <Prose text={step.how} />}
            {step.proof === "" ? null : (
              <p className="rb-proof">
                <span>Done when</span> {step.proof}
              </p>
            )}
            {here || phase === "locked" ? <LastTime {...props} /> : null}
            <Body {...props} phase={phase} />
            {here || phase === "locked" ? held.fixed ? null : <Due {...props} /> : null}
            {phase === "locked" || held.fixed ? null : <Lesson {...props} />}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** What the user learned from this step before, where it helps: on the step itself. */
function LastTime({ others, step }: At) {
  const before = learned(others, step.id);
  return before === undefined ? null : (
    <p className="rb-last">
      <b>From {before.from}</b> {before.lines.join(" · ")}
    </p>
  );
}

function Body(props: At & { phase: Phase }) {
  const { held, step, entry, at, phase, links } = props;
  const last = entry.attempts.at(-1);
  const turn = entry.attempts.length;
  const act = held.act;
  const mine = step.owner === null || entry.mine !== null;
  const name = step.owner !== null && links.openTeammate !== undefined ? <button type="button" className="rb-link" onClick={() => links.openTeammate!(step.owner!)}>{step.ownerName}</button> : step.ownerName;
  switch (phase) {
    case "locked":
      return <p className="rb-aside">Opens when step {at} is done.</p>;
    case "left":
      return last?.result == null ? <p className="rb-aside">Not done when the run stopped.</p> : <Results {...props} />;
    case "done":
      return (
        <>
          <Results {...props} />
          <Before entry={entry} />
          {entry.done!.evidence === "" ? null : (
            <div className="rb-paper" aria-label="Your proof">
              <Prose text={entry.done!.evidence} />
            </div>
          )}
          <p className="rb-verdict" data-by={entry.done!.by}>
            {entry.done!.by === "check" ? "Went on by itself: the proof was found in the result." : mine ? `Done by you, ${moment(entry.done!.at)}.` : `Approved by you${overruled(step, entry) === undefined ? "" : " without its proof"}, ${moment(entry.done!.at)}.`}
            {canReopen(held.run, at) && !held.fixed ? (
              <Button look="quiet" disabled={held.busy} onClick={() => void act({ do: "reopen", at })}>
                Open again
              </Button>
            ) : null}
          </p>
        </>
      );
    case "yours":
      return (
        <>
          {entry.mine === null ? null : <Results {...props} />}
          <Before entry={entry} />
          <Say
            label={step.proof === "" ? "Anything to keep in the record?" : "Your proof"}
            hint={step.proof === "" ? "Optional." : "A link, a number, or the text itself."}
            send="Mark as done"
            optional={step.proof === ""}
            first={entry.before.at(-1)?.evidence}
            keep={`${held.run.id}.${step.id}`}
            busy={held.busy}
            onSend={(evidence) => act({ do: "submit", at, evidence })}
          />
          {entry.mine === null ? null : (
            <div className="rb-actions">
              <Button look="quiet" disabled={held.busy} onClick={() => void act({ do: "giveBack", at })}>
                Give it back to {step.ownerName}
              </Button>
            </div>
          )}
        </>
      );
    case "starting":
      return (
        <>
          <Results {...props} />
          <Doing>Giving it to {name}.</Doing>
          <TakeOver held={held} at={at} />
        </>
      );
    case "working":
      return <Working {...props} name={name} taskId={last!.taskId!} sessionId={last!.sessionId} />;
    case "checking":
      return (
        <>
          <Results {...props} />
          <Doing>Comparing the result with what proves it.</Doing>
        </>
      );
    case "stuck":
    case "failed": {
      const why = phase === "stuck" ? last!.trouble!.why : last!.result!.how === "cancelled" ? "The task was cancelled." : last!.result!.text;
      return (
        <>
          <div className="rb-verdict" data-by="problem">
            <span>
              {phase === "stuck" ? `This couldn’t be given to ${step.ownerName}.` : `${step.ownerName} didn’t finish.`} {why}
            </span>
          </div>
          <div className="rb-actions">
            <Button look="primary" disabled={held.busy} onClick={() => void act({ do: "again", at, turn })}>
              Try again
            </Button>
            <Button disabled={held.busy} onClick={() => void act({ do: "takeOver", at })}>
              Do it myself
            </Button>
          </div>
        </>
      );
    }
    case "decide":
      return <Decide {...props} />;
  }
}

const TakeOver = ({ held, at }: { held: Held; at: number }) => (
  <div className="rb-actions">
    <Button look="quiet" disabled={held.busy} onClick={() => void held.act({ do: "takeOver", at })}>
      Do it myself
    </Button>
  </div>
);
/** The times it was done before it was opened again. */
const Before = ({ entry }: { entry: Entry }) =>
  entry.before.map((one) => (
    <details key={one.at} className="rb-earlier" open={entry.done === null}>
      <summary>Done {moment(one.at)}, then opened again</summary>
      {one.evidence === "" ? null : (
        <div className="rb-paper">
          <Prose text={one.evidence} />
        </div>
      )}
    </details>
  ));

/** A model's word and the user's never look the same: this one is a found quote, or a doubt. */
function Verdict({ entry }: { entry: Entry }) {
  const last = entry.attempts.at(-1);
  if (last?.check == null) return null;
  const { met, quote, missing, failed } = last.check;
  if (failed) return <p className="rb-verdict" data-by="none">Not checked: no model answered. Read it against the proof yourself.</p>;
  return met ? (
    <p className="rb-verdict" data-by="check">
      <span>
        <b>Found in the result</b> “{quote}”
      </span>
    </p>
  ) : (
    <p className="rb-verdict" data-by="doubt">
      <span>
        <b>Proof not found</b> {missing}
      </span>
    </p>
  );
}

function Results({ entry, step }: At) {
  const last = entry.attempts.at(-1);
  return (
    <>
      {sentBack(entry).map((one, i) => (
        <details key={i} className="rb-earlier">
          <summary>
            Result {i + 1}, sent back: {one.note}
          </summary>
          <div className="rb-paper">
            <Prose text={one.result} />
          </div>
        </details>
      ))}
      {last?.result?.how !== "completed" ? null : (
        <>
          <div className="rb-paper" tabIndex={0} role="region" aria-label={`${step.ownerName}’s result`}>
            {last.result.text.trim() === "" ? <p className="rb-aside">The result was empty.</p> : <Prose text={last.result.text} found={last.check?.quote} />}
          </div>
          <Verdict entry={entry} />
        </>
      )}
    </>
  );
}

function Decide(props: At) {
  const { held, step, entry, at } = props;
  const [back, setBack] = useState<boolean>();
  const turn = entry.attempts.length;
  const check = entry.attempts.at(-1)?.check;
  const doubt = check != null && !check.met && !check.failed;
  return (
    <>
      <Results {...props} />
      {back ? (
        <Say
          label={`What should ${step.ownerName} change?`}
          hint={`${step.ownerName} goes on from this result, with your note.`}
          send="Send it back"
          busy={held.busy}
          keep={`${held.run.id}.${step.id}.back`}
          onSend={(note) => held.act({ do: "back", at, turn, note })}
          onCancel={() => setBack(false)}
        />
      ) : (
        <div className="rb-actions">
          <Button look={doubt ? undefined : "primary"} disabled={held.busy} onClick={() => void held.act({ do: "approve", at, turn })}>
            {doubt ? "Approve anyway" : "Approve"}
          </Button>
          <Button look={doubt ? "primary" : undefined} autoFocus={back === false} disabled={held.busy} onClick={() => setBack(true)}>
            Send back
          </Button>
          <Button look="quiet" disabled={held.busy} onClick={() => void held.act({ do: "takeOver", at })}>
            Do it myself
          </Button>
        </div>
      )}
    </>
  );
}

const Doing = ({ children }: { children: React.ReactNode }) => (
  <p className="rb-doing">
    <i aria-hidden="true" />
    <span>{children}</span>
  </p>
);

function Working(props: At & { name: React.ReactNode; taskId: string; sessionId: string }) {
  const { held, at, step, name, taskId, sessionId, now } = props;
  const client = usePageClient();
  const inbox = useInbox(true);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const wait = waitsOf(inbox, taskId)[0];
  // Ended, but never heard here: Runbooks was off at the time.
  const over = ["done", "failed", "cancelled"].includes(inbox?.tasks.find((one) => one.id === taskId)?.status ?? "");
  const [overAt, setOverAt] = useState<number>();
  useEffect(() => setOverAt(over ? Date.now() : undefined), [over]);
  const answer = async (to: Wait, said: string | boolean): Promise<boolean> => {
    setBusy(true);
    setProblem(undefined);
    try {
      await answerWait(client, sessionId, taskId, to, said);
      return true;
    } catch (error) {
      setProblem(`Your answer didn’t go through. ${errorText(error)}`);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Results {...props} />
      {overAt !== undefined && now - overAt > 10_000 ? (
        <Problem>{step.ownerName}’s task ended, but the result didn’t arrive here. You can read it in the task, or do the step yourself.</Problem>
      ) : wait === undefined ? (
        <Doing>{name} is on it. You can close this, and the result will be here.</Doing>
      ) : (
        <div className="rb-question">
          <p>
            <b>{step.ownerName} needs an answer.</b> {wait.prompt}
          </p>
          {wait.takes === "elsewhere" ? (
            <p className="rb-aside">Answer it in Teammates’ Inbox. The run goes on from there.</p>
          ) : wait.takes === "words" ? (
            <Say key={wait.id} label="Your answer" send="Send" busy={busy} onSend={(text) => answer(wait, text)} />
          ) : (
            <div className="rb-actions">
              <Button look="primary" disabled={busy} onClick={() => void answer(wait, true)}>
                Yes
              </Button>
              <Button disabled={busy} onClick={() => void answer(wait, false)}>
                No
              </Button>
            </div>
          )}
        </div>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <TakeOver held={held} at={at} />
    </>
  );
}

/** The day a step is due, in this run alone. */
function Due({ held, entry, at }: At) {
  const [open, setOpen] = useState<boolean>();
  const [day, setDay] = useState("");
  const keep = async (next: string | null) => {
    if (await held.act({ do: "due", at, day: next })) setOpen(false);
  };
  if (!open) {
    return (
      <div className="rb-lesson-line">
        <Button
          look="quiet"
          autoFocus={open === false}
          onClick={() => {
            setDay(entry.due ?? dayOf(Date.now()));
            setOpen(true);
          }}
        >
          {entry.due === null ? "Set a due date" : "Change the due date"}
        </Button>
      </div>
    );
  }
  return (
    <form
      className="rb-say"
      onSubmit={(event) => {
        event.preventDefault();
        void keep(day);
      }}
    >
      <label className="rb-label">
        <span>Due</span>
        <input className="rb-field rb-short" type="date" autoFocus required value={day} onChange={(event) => setDay(event.target.value)} />
      </label>
      <div className="rb-actions">
        <Button type="submit" disabled={held.busy || day === ""}>
          Set the date
        </Button>
        {entry.due === null ? null : (
          <Button look="quiet" disabled={held.busy} onClick={() => void keep(null)}>
            No due date
          </Button>
        )}
        <Button look="quiet" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The user's note for next time: shown on this step in the next run, and beside it in the editor. */
function Lesson({ held, entry, at }: At) {
  const [open, setOpen] = useState<boolean>();
  if (open) return <Say label="For next time" hint="The next run shows it on this step, and a teammate who does the step is told." send="Keep" optional first={entry.lesson} busy={held.busy} onSend={async (text) => (await held.act({ do: "lesson", at, text })) && (setOpen(false), true)} onCancel={() => setOpen(false)} />;
  return (
    <div className="rb-lesson-line">
      {entry.lesson === "" ? null : <span>For next time: {entry.lesson}</span>}
      <Button look="quiet" autoFocus={open === false} onClick={() => setOpen(true)}>
        {entry.lesson === "" ? "Add a note for next time" : "Change"}
      </Button>
    </div>
  );
}

/** One field and its button. With `keep`, what is half written stays in this browser. */
function Say(props: { label: string; hint?: string; send: string; first?: string; optional?: boolean; danger?: boolean; keep?: string; busy: boolean; onSend: (text: string) => Promise<boolean>; onCancel?: () => void }) {
  const key = props.keep === undefined ? undefined : `runbooks.said.${props.keep}`;
  const [text, setText] = useState(() => (key === undefined ? null : localStorage.getItem(key)) ?? props.first ?? "");
  const set = (next: string) => {
    setText(next);
    if (key === undefined) return;
    if (next === "") localStorage.removeItem(key);
    else localStorage.setItem(key, next);
  };
  return (
    <form
      className="rb-say"
      onSubmit={(event) => {
        event.preventDefault();
        void props.onSend(text).then((done) => done && set(""));
      }}
    >
      <label className="rb-label">
        <span>{props.label}</span>
        {props.hint === undefined ? null : <small>{props.hint}</small>}
        <textarea className="rb-field" rows={2} autoFocus={props.onCancel !== undefined} value={text} onChange={(event) => set(event.target.value)} />
      </label>
      <div className="rb-actions">
        <Button type="submit" look={props.danger ? "danger" : props.onCancel === undefined ? "primary" : undefined} disabled={props.busy || (props.optional !== true && text.trim() === "")}>
          {props.send}
        </Button>
        {props.onCancel === undefined ? null : (
          <Button look="quiet" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
