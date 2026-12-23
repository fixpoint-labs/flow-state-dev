/** One question: what the evidence says and depends on, the table that weighs it, and the way to a decision. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Held, today, useAnalyst } from "./api";
import { dependsOn, favorsOther, LONGEST, margin, missing, overtaken, type Question, standings, verdict, writeUp } from "./rules";
import type { Links } from "./shared/page";
import { Button, Problem } from "./shared/parts";
import { Table } from "./table";

type Props = { held: Held; question: Question };

export function QuestionView({ held, question, sample = false, onBack, openTeammate }: Props & { sample?: boolean; onBack?: () => void } & Links) {
  const [form, setForm] = useState<"decide" | "reword">();
  const { decision, answers } = question;
  const close = () => setForm(undefined);
  const remove = () => {
    const at = held.board.questions.indexOf(question);
    held.edit([{ do: "remove", question: question.id }], { question: question.id, said: "Question removed.", edits: [{ do: "restore", question, at }] });
    onBack?.();
  };
  return (
    <article className="eb-question">
      <header className="eb-head">
        {onBack === undefined ? null : (
          <Button look="quiet" className="eb-back" onClick={onBack}>
            ← All questions
          </Button>
        )}
        {form === "reword" ? (
          <Reword held={held} question={question} onDone={close} />
        ) : (
          <div className="eb-title">
            <h2>{question.text}</h2>
            {sample ? null : (
              <span className="eb-acts">
                <Button look="quiet" onClick={() => setForm("reword")}>
                  Reword
                </Button>
                <Button look="quiet" onClick={remove}>
                  Remove
                </Button>
              </span>
            )}
          </div>
        )}
      </header>
      <div className="eb-case">
        <Summary question={question} />
        {form === "decide" ? (
          <Decide held={held} question={question} onDone={close} />
        ) : (
          <div className="eb-acts">
            {decision === null ? (
              <Button look={question.evidence.length > 0 ? "primary" : undefined} disabled={answers.length === 0} onClick={() => setForm("decide")}>
                Decide
              </Button>
            ) : (
              <Button onClick={() => held.edit([{ do: "decide", question: question.id, decision: null }], { question: question.id, said: "Reopened.", edits: [{ do: "decide", question: question.id, decision }] })}>Reopen</Button>
            )}
            <CopyWriteUp question={question} />
            {sample ? null : <AnalystButtons question={question} />}
          </div>
        )}
        {sample ? null : <AnalystSays question={question} openTeammate={openTeammate} />}
      </div>
      <div className="eb-work">
        <Said held={held} question={question.id} />
        <Table held={held} question={question} />
      </div>
    </article>
  );
}

/** A stored day the way the user's own browser writes one. */
const inWords = (day: string) => new Date(`${day}T12:00`).toLocaleDateString(undefined, { dateStyle: "long" });

/** The one thing to read: what was decided or is favored, what that depends on, and what is still open. */
function Summary({ question }: { question: Question }) {
  const { decision } = question;
  const changed = overtaken(question);
  const open = decision === null ? missing(question) : [];
  const chosen = decision === null ? undefined : question.answers.find((one) => one.id === decision.answer)!;
  return (
    <section className="eb-summary" aria-label="Where it stands" data-again={changed !== "" || undefined}>
      <p className="eb-verdict">{chosen === undefined ? verdict(question) : `Decided: ${chosen.text}`}</p>
      {decision === null || decision.note === "" ? null : <p>{decision.note}</p>}
      {decision === null ? null : <p className="eb-soft">{inWords(decision.on)}</p>}
      {changed === "" ? null : <p className="eb-again">{changed}. You may want to look at this again.</p>}
      {dependsOn(question) === "" ? null : <p>{[changed === "" ? favorsOther(question) : "", dependsOn(question)].filter(Boolean).join(" ")}</p>}
      {open.length === 0 ? null : (
        <ul className="eb-open" aria-label="Still open">
          {open.map((one) => (
            <li key={one}>{one}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Reword({ held, question, onDone }: Props & { onDone: () => void }) {
  const [text, setText] = useState(question.text);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === question.text || held.edit([{ do: "reword", question: question.id, text }], { question: question.id, said: "Reworded.", edits: [{ do: "reword", question: question.id, text: question.text }] })) onDone();
  };
  return (
    <form className="eb-line" onSubmit={save}>
      <input autoFocus className="eb-field" aria-label="The question" maxLength={LONGEST.question} value={text} onChange={(event) => setText(event.target.value)} />
      <Button type="submit" disabled={text.trim() === ""}>
        Save
      </Button>
      <Button look="quiet" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}

function Decide({ held, question, onDone }: Props & { onDone: () => void }) {
  const { all, leader } = standings(question);
  const [answer, setAnswer] = useState(leader?.id ?? "");
  const [note, setNote] = useState("");
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (held.edit([{ do: "decide", question: question.id, decision: { answer, note, on: today(), margin: margin(question, answer) } }], { question: question.id, said: "Decided.", edits: [{ do: "decide", question: question.id, decision: null }] })) onDone();
  };
  return (
    <form className="eb-form eb-decide" aria-label="Decide" onSubmit={save}>
      <fieldset>
        <legend>What did you decide?</legend>
        {all.map((one) => (
          <label key={one.answer.id} className="eb-radio">
            <input type="radio" name="eb-decided" checked={answer === one.answer.id} onChange={() => setAnswer(one.answer.id)} />
            {one.answer.text}
          </label>
        ))}
      </fieldset>
      <label>
        Why, in a sentence or two
        <textarea className="eb-field" rows={2} placeholder="Optional. It goes into the write-up." maxLength={LONGEST.note} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="eb-acts">
        <Button type="submit" look="primary" disabled={!question.answers.some((one) => one.id === answer)}>
          Save decision
        </Button>
        <Button look="quiet" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Copies the write-up, or shows it to be copied by hand where the browser won't. */
function CopyWriteUp({ question }: { question: Question }) {
  const [state, setState] = useState<"copied" | "shown">();
  const shown = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (state === "shown") shown.current?.select();
    if (state !== "copied") return;
    const later = setTimeout(() => setState(undefined), 2_500);
    return () => clearTimeout(later);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(writeUp(question));
      setState("copied");
    } catch {
      setState("shown"); // No clipboard on a page without HTTPS, or the user said no to it.
    }
  };
  return (
    <>
      <Button disabled={question.answers.length === 0} onClick={() => void copy()}>
        <span aria-live="polite">{state === "copied" ? "Copied" : "Copy write-up"}</span>
      </Button>
      {state === "shown" ? (
        <label className="eb-by-hand">
          Your browser wouldn't copy it. Copy it from here:
          <textarea ref={shown} readOnly className="eb-field" rows={8} value={writeUp(question)} />
        </label>
      ) : null}
    </>
  );
}

function AnalystButtons({ question }: { question: Question }) {
  const { find, challenge } = useAnalyst(question.id);
  return (
    <>
      <Button disabled={find.busy} aria-busy={find.busy} onClick={() => find.start()}>
        {find.busy ? "Analyst is looking…" : question.answers.length < 2 ? "Have Analyst start" : "Find evidence"}
      </Button>
      {standings(question).leader === null && !challenge.busy ? null : (
        <Button disabled={challenge.busy} aria-busy={challenge.busy} title="Analyst tries to prove the leading answer wrong" onClick={() => challenge.start()}>
          {challenge.busy ? "Analyst is challenging it…" : "Challenge the answer"}
        </Button>
      )}
    </>
  );
}

/** Analyst's last words on finding and on challenging. */
function AnalystSays({ question, openTeammate }: { question: Question } & Links) {
  const { find, challenge } = useAnalyst(question.id);
  return [find, challenge].map(({ heard, dismiss }, at) =>
    heard === undefined ? null : heard.failed !== undefined ? (
      <Problem key={at} onRetry={heard.again}>
        {heard.failed}
      </Problem>
    ) : (
      <div key={at} role="status" className="eb-note">
        <span>
          <strong>Analyst:</strong> {heard.said || "Done."}
        </span>
        {openTeammate === undefined ? null : (
          <Button look="quiet" onClick={() => openTeammate("teammates.evidence-board-analyst")}>
            Open Analyst
          </Button>
        )}
        <Button look="quiet" onClick={dismiss}>
          Close
        </Button>
      </div>
    ),
  );
}

/** What the last change did, with the way back, or why it didn't happen. */
export function Said({ held, question }: { held: Held; question?: string }) {
  // A change to another question would read as if it were about this one.
  const undo = question === undefined || held.undo?.question === question ? held.undo : undefined;
  return (
    <>
      {held.problem === undefined ? null : <Problem onRetry={held.problem.again} retry="Save again">{held.problem.said}</Problem>}
      <div role="status" className="eb-said" data-shown={undo !== undefined || undefined}>
        {undo === undefined ? null : (
          <>
            <span>{undo.said}</span>
            {undo.edits.length === 0 ? null : <Button onClick={held.takeBack}>Undo</Button>}
          </>
        )}
      </div>
    </>
  );
}
