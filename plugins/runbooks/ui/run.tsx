/** One run: its steps in order, the one it is at open, with what has to be decided. */
import { useEffect, useRef, useState } from "react";
import { Announce, Button, errorText, Problem, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import type { Held } from "./api";
import { useInbox, useNow } from "./api";
import { ANYONE, canReopen, currentOf, dayOf, doerOf, earlier, type Entry, handedTo, learned, overruled, phaseOf, type Phase, pressing, type Run, type Step, tookAll, tookOf, UNCHECKED, unchecked } from "./rules";
import { Prose } from "./prose";
import { answerWait, type Wait, waitsOf } from "./work";
import { dueOf, long, moment, pressWords, runMarkdown, standing, waited, whoOf } from "./words";
import { Copy } from "./copy";

/** What a run opens things with. The sample has none, and shows a teammate's name as plain text. */
export type RunLinks = Partial<Pick<WorkstationLinks, "openTeammate">>;

interface At {
  readonly held: Held;
  readonly step: Step;
  readonly entry: Entry;
  readonly at: number;
  readonly now: number;
  readonly links: RunLinks;
  /** The other runs of this runbook. */
  readonly others: readonly Run[];
}

export function RunScreen({ held, last, others, links }: { held: Held; /** The finished run before this one. */ last: Run | undefined; others: readonly Run[]; links: RunLinks }) {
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
      <Outcome run={run} />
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

/** What a finished run came to: what its last step handed over. */
function Outcome({ run }: { run: Run }) {
  const entry = run.entries.at(-1)!;
  if (run.ended?.how !== "done") return null;
  const text = (entry.done!.evidence || (entry.mine === null ? entry.attempts.at(-1)?.result?.text : undefined))?.trim();
  if (!text) return null;
  return (
    <section className="rb-section" aria-label="What came of it">
      <h3>{run.steps.at(-1)!.title}</h3>
      <div className="rb-paper rb-outcome">
        <Prose text={text} />
      </div>
      <div className="rb-actions">
        <Copy text={() => text}>Copy this</Copy>
      </div>
    </section>
  );
}

const MARK: Partial<Record<Phase, string>> = { done: "✓", left: "–" };
function StepPart({ before, ...props }: At & { before: number | undefined }) {
  const { step, entry, at, now } = props;
  const held = withNote(props);
  const [shown, setShown] = useState(false);
  const phase = phaseOf(held.run, at, now);
  const took = tookOf(held.run, at, now);
  const here = !["done", "locked", "left"].includes(phase);
  const words = [
    whoOf(step, entry),
    overruled(step, entry) === undefined ? "" : "approved anyway",
    unchecked(step, entry) ? "approved without a check" : "",
    phase === "done" && took !== undefined ? long(took.all) : "",
    phase === "done" && took !== undefined && took.back > 0 ? `sent back ${took.back === 1 ? "once" : `${took.back} times`}` : "",
    phase === "locked" && step.approval ? "then your approval" : "",
    here && took !== undefined ? `open for ${long(took.all)}` : "",
    before !== undefined && phase !== "left" ? `last time ${long(before)}` : "",
  ];
  const due = phase === "left" ? "" : dueOf(entry, dayOf(now));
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
            <span className="wsp-hidden">{phase === "done" ? "Done" : phase === "locked" ? "Not yet open" : "Not done"}</span>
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
            {step.owner !== ANYONE || phase === "yours" ? null : <Chosen entry={entry} />}
            {here || phase === "locked" ? <LastTime {...props} /> : null}
            <Body {...props} held={held} phase={phase} />
            {here || phase === "locked" ? held.fixed ? null : <Due {...props} /> : null}
            {phase === "locked" || held.fixed ? null : <Lesson {...props} />}
          </div>
        ) : null}
        {phase === "decide" || held.fixed ? null : <Unsent name={backOf(held.run, step)} />}
        {phase === "yours" || held.fixed ? null : <Unsent name={proofOf(held.run, step)} />}
      </div>
    </li>
  );
}

// What is half written on a step stays in this browser, under these names.
const proofOf = (run: Run, step: Step) => `runbooks.said.${run.id}.${step.id}`;
const backOf = (run: Run, step: Step) => `${proofOf(run, step)}.back`;
const lessonOf = (run: Run, step: Step) => `${proofOf(run, step)}.lesson`;

/** `held`, with a note for next time that is still being written kept along with the decision that closes the step. */
function withNote({ held, step, at }: At): Held {
  return {
    ...held,
    act: async (edit) => {
      const name = lessonOf(held.run, step);
      const text = localStorage.getItem(name);
      if (text !== null && (edit.do === "approve" || edit.do === "submit")) {
        if (!(await held.act({ do: "lesson", at, text }))) return false;
        localStorage.removeItem(name);
      }
      if (edit.do === "back") return held.act(edit);
      // Decided another way here, so a half-written note to send it back isn't wanted.
      const back = localStorage.getItem(backOf(held.run, step));
      localStorage.removeItem(backOf(held.run, step));
      const done = await held.act(edit);
      if (!done && back !== null) localStorage.setItem(backOf(held.run, step), back);
      return done;
    },
  };
}

/** Something half written on a step that has moved on since, in another window. */
function Unsent({ name }: { name: string }) {
  const [gone, setGone] = useState(false);
  const text = localStorage.getItem(name);
  if (gone || text === null) return null;
  return (
    <div className="wsp-note">
      <span>The step moved on before you sent this: “{text}”</span>
      <Button
        look="quiet"
        onClick={() => {
          localStorage.removeItem(name);
          setGone(true);
        }}
      >
        Discard
      </Button>
    </div>
  );
}

/** Who the plugin chose for the step, and why. */
function Chosen({ entry }: { entry: Entry }) {
  const doer = entry.attempts.at(-1)?.doer;
  return doer == null ? null : (
    <p className="rb-proof">
      <span>Why {doer.name}</span> {doer.why}
    </p>
  );
}

/** What the user learned from this step before, where it helps: on the step itself. */
function LastTime({ others, step }: At) {
  return learned(others, step.id).lines.map(({ from, text }, i) => (
    <p key={i} className="rb-last">
      <b>From {from}</b> {text}
    </p>
  ));
}

function Body(props: At & { phase: Phase }) {
  const { held, step, entry, at, phase, links } = props;
  const last = entry.attempts.at(-1);
  const turn = entry.attempts.length;
  const act = held.act;
  const mine = step.owner === null || entry.mine !== null;
  const doer = doerOf(step, entry);
  const name = doer.id !== null && links.openTeammate !== undefined ? <button type="button" className="rb-link" onClick={() => links.openTeammate!(doer.id!)}>{doer.name}</button> : doer.name;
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
            <div className="rb-paper" aria-label="Your note">
              <Prose text={entry.done!.evidence} />
            </div>
          )}
          <p className="rb-verdict" data-by={entry.done!.by}>
            {entry.done!.by === "check" ? "Went on by itself: the result holds up." : mine ? `Done by you, ${moment(entry.done!.at)}.` : `Approved by you${overruled(step, entry) !== undefined ? ", although something was missing" : unchecked(step, entry) ? " without a check" : ""}, ${moment(entry.done!.at)}.`}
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
          <Handed run={held.run} at={at} />
          {entry.mine === null ? null : <Results {...props} />}
          <Before entry={entry} />
          <Say
            label={at === held.run.steps.length - 1 ? "Anything to note?" : "Anything the next step should know?"}
            hint="Optional. It stays in the record."
            send="Mark as done"
            optional
            first={entry.before.at(-1)?.evidence}
            keep={proofOf(held.run, step)}
            from={entry.mine !== null && last?.result?.how === "completed" ? { name: `Start from ${doer.name}’s result`, text: last.result.text } : undefined}
            busy={held.busy}
            onSend={(evidence) => act({ do: "submit", at, evidence })}
          />
          <div className="rb-actions">
            <Button look="quiet" disabled={held.busy} onClick={() => void act({ do: "giveBack", at })}>
              {entry.mine === null ? "Have a teammate do it" : `Give it back to ${doer.id === null ? "my team" : doer.name}`}
            </Button>
          </div>
        </>
      );
    case "starting":
      return (
        <>
          <Results {...props} />
          <Doing>{doer.id === null ? "Choosing the teammate who fits." : <>Giving it to {name}.</>}</Doing>
          <TakeOver held={held} at={at} />
        </>
      );
    case "working":
      return <Working {...props} name={name} taskId={last!.taskId!} sessionId={last!.sessionId} />;
    case "checking":
      return (
        <>
          <Results {...props} />
          <Doing>Checking the result.</Doing>
        </>
      );
    case "stuck":
    case "failed": {
      const why = phase === "stuck" ? last!.trouble!.why : last!.result!.how === "cancelled" ? "The task was cancelled." : last!.result!.text;
      return (
        <>
          <div className="rb-verdict" data-by="problem">
            <span>
              {phase === "stuck" ? (doer.id === null ? "Nobody has this step yet." : `This couldn’t be given to ${doer.name}.`) : `${doer.name} didn’t finish.`} {why}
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
/** What the step before came to, there to read in a step of the user's own. */
function Handed({ run, at }: { run: Run; at: number }) {
  const handed = handedTo(run, at);
  return handed === undefined ? null : (
    <details className="rb-earlier" open>
      <summary>
        From step {handed.at + 1}, by {handed.by}: {run.steps[handed.at]!.title}
      </summary>
      <div className="rb-paper" tabIndex={0} role="region" aria-label={`From step ${handed.at + 1}`}>
        <Prose text={handed.text} />
      </div>
    </details>
  );
}
/** The times it was done before it was opened again. */
const Before = ({ entry }: { entry: Entry }) =>
  entry.before.map((one) => one.evidence === "" ? <p key={one.at} className="rb-aside">Done {moment(one.at)}, then opened again.</p> : (
    <details key={one.at} className="rb-earlier" open={entry.done === null}>
      <summary>Done {moment(one.at)}, then opened again</summary>
      <div className="rb-paper">
        <Prose text={one.evidence} />
      </div>
    </details>
  ));

/** A model's word and the user's never look the same: this one is a found quote, or a doubt. */
function Verdict({ held, entry, at, now }: At) {
  const check = entry.attempts.at(-1)!.check;
  if (check === null && phaseOf(held.run, at, now) === "checking") return null;
  const { met, quote, missing, failed, absent } = check ?? UNCHECKED;
  if (failed) return <p className="rb-verdict" data-by="none">Not checked: the check came to no clear answer. Read it yourself.</p>;
  return met ? (
    <p className="rb-verdict" data-by="check">
      <span>
        <b>Found in the result</b> “{quote}”
      </span>
    </p>
  ) : (
    <p className="rb-verdict" data-by="doubt">
      <span>
        <b>{absent ? "Nothing to work on" : "Still missing"}</b> {missing}
      </span>
    </p>
  );
}

function Results(props: At) {
  const { entry, step } = props;
  const { name } = doerOf(step, entry);
  const last = entry.attempts.at(-1);
  return (
    <>
      {earlier(entry).map((one, i) => (
        <details key={i} className="rb-earlier">
          <summary>
            Result {i + 1}, {one.note === null ? "set aside" : `sent back${one.auto ? " by the check" : ""}: ${one.note}`}
          </summary>
          <div className="rb-paper">
            <Prose text={one.result} />
          </div>
        </details>
      ))}
      {last?.result?.how !== "completed" ? null : (
        <>
          <div className="rb-paper" tabIndex={0} role="region" aria-label={`${name}’s result`}>
            {last.result.text.trim() === "" ? <p className="rb-aside">The result was empty.</p> : <Prose text={last.result.text} found={last.check?.quote} />}
          </div>
          <Verdict {...props} />
        </>
      )}
    </>
  );
}

function Decide(props: At) {
  const { held, step, entry, at } = props;
  const [back, setBack] = useState<boolean>();
  const { name } = doerOf(step, entry);
  const turn = entry.attempts.length;
  const check = entry.attempts.at(-1)?.check;
  const doubt = check != null && !check.met && !check.failed;
  return (
    <>
      <Results {...props} />
      {back ? (
        <Say
          label={`What should ${name} change?`}
          hint={`${name} goes on from this result, with your note.`}
          send="Send it back"
          busy={held.busy}
          keep={backOf(held.run, step)}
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
  const client = useClient();
  const plain = doerOf(step, props.entry).name;
  const { value: inbox, answered } = useInbox(true);
  const [problem, setProblem] = useState<string>();
  const [sending, setBusy] = useState(false);
  // A question from before this screen opened may be answered already.
  const busy = sending || !answered;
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
      {overAt !== undefined && now - overAt > 45_000 ? (
        <Problem>{plain}’s task ended, but the result hasn’t arrived here. Runbooks is asking again.</Problem>
      ) : wait === undefined ? (
        <Doing>{name} is on it. You can close this. The run goes on by itself.</Doing>
      ) : (
        <div className="rb-question">
          <p>
            {wait.takes === "pull-request" ? <><b>{plain} opened a pull request.</b> The step is done once it is merged or closed.</> : wait.takes === "review" ? <><b>{plain} changed the project.</b> The changes wait for your review.</> : <><b>{plain} needs an answer.</b> {wait.prompt}</>}
          </p>
          {wait.takes === "pull-request" ? (
            <p className="rb-aside">To go on before that, choose “Do it myself” and mark it done. The pull request stays open.</p>
          ) : wait.takes === "elsewhere" || wait.takes === "review" ? (
            <p className="rb-aside">Open it in Workstation’s Inbox. The run goes on once you have answered.</p>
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
        <input className="wsp-field rb-short" type="date" autoFocus required value={day} onChange={(event) => setDay(event.target.value)} />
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
function Lesson({ held, step, entry, at, others }: At) {
  const keep = lessonOf(held.run, step);
  const [open, setOpen] = useState<boolean | undefined>(() => localStorage.getItem(keep) !== null || undefined);
  // The last run's note goes on by itself until the user says otherwise.
  const note = entry.lesson ?? learned(others, step.id).note;
  if (open) return <Say label="For next time" hint="The next run shows it on this step, and a teammate who does the step is told." send="Keep" optional first={note} keep={keep} busy={held.busy} onSend={async (text) => (await held.act({ do: "lesson", at, text })) && (setOpen(false), true)} onCancel={() => (localStorage.removeItem(keep), setOpen(false))} />;
  return (
    <div className="rb-lesson-line">
      {!entry.lesson ? null : <span>For next time: {entry.lesson}</span>}
      <Button look="quiet" autoFocus={open === false} onClick={() => setOpen(true)}>
        {note === "" ? "Add a note for next time" : "Change the note for next time"}
      </Button>
    </div>
  );
}

/** One field and its button. */
function Say(props: { label: string; hint?: string; send: string; first?: string; optional?: boolean; danger?: boolean; /** The name it is kept under in this browser while it is half written. */ keep?: string; /** Something to begin from, at a press. */ from?: { name: string; text: string } | undefined; busy: boolean; onSend: (text: string) => Promise<boolean>; onCancel?: () => void }) {
  const key = props.keep;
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
        // Out of the way first: once it is sent, nothing half written is left.
        const sent = text;
        if (key !== undefined) localStorage.removeItem(key);
        void props.onSend(sent).then((done) => set(done ? "" : sent));
      }}
    >
      <label className="rb-label">
        <span>{props.label}</span>
        {props.hint === undefined ? null : <small>{props.hint}</small>}
        <textarea className="wsp-field" rows={text.length > 200 ? 8 : 2} autoFocus={props.onCancel !== undefined} value={text} onChange={(event) => set(event.target.value)} />
      </label>
      <div className="rb-actions">
        <Button type="submit" look={props.danger ? "danger" : props.onCancel === undefined ? "primary" : undefined} disabled={props.busy || (props.optional !== true && text.trim() === "")}>
          {props.send}
        </Button>
        {props.from === undefined || text.trim() !== "" ? null : <Button onClick={() => set(props.from!.text)}>{props.from.name}</Button>}
        {props.onCancel === undefined ? null : (
          <Button look="quiet" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
