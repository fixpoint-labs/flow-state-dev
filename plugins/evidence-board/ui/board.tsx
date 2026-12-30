/** The Evidence Board: the user's questions, one of them opened, or a reply waiting to be put to one. */
import { type FormEvent, useMemo, useState } from "react";
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, useKept, useSampleBoard, useStoredBoard } from "./api";
import { useEscape, useFocusKept } from "./focus";
import { heldReply } from "./held-reply";
import { TooLong, tooLong } from "./field";
import { FromReply } from "./from-reply";
import { QuestionView, Said } from "./question";
import { freshId, LONGEST, overtaken, type Question, verdict } from "./rules";
import { SAMPLE } from "./sample";
import "./evidence-board.css";

/** The whole board. `open` is the id of the question on screen, or of the reply that was brought. */
export function Board({ open, onOpen, openTeammate }: { open: string | undefined; onOpen: (id: string | undefined) => void } & Pick<WorkstationLinks, "openTeammate">) {
  const held = useStoredBoard();
  const keepsFocus = useFocusKept();
  const reply = useMemo(() => heldReply(open), [open]);
  const question = held.board.questions.find((one) => one.id === open);
  return (
    <div ref={keepsFocus}>
      {/* A new element for each screen, so that each starts at its beginning. */}
      <Screen key={open ?? ""} accent="iris" className="eb-root">
        {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Workstation isn't answering." : "The board didn't load."}</Problem>}
        {!held.loaded ? (
          held.failed === undefined ? (
            <Loading label="Loading the board" />
          ) : null
        ) : reply !== undefined ? (
          <FromReply held={held} reply={reply} onDone={onOpen} />
        ) : question !== undefined ? (
          <QuestionView held={held} question={question} onBack={() => onOpen(undefined)} openTeammate={openTeammate} />
        ) : (
          <Home held={held} onShow={onOpen} openTeammate={openTeammate} />
        )}
      </Screen>
    </div>
  );
}

/** Every question, and the way to a new one. */
function Home({ held, onShow, openTeammate }: { held: Held; onShow: (id: string) => void } & Pick<WorkstationLinks, "openTeammate">) {
  const { questions } = held.board;
  const [text, setText] = useState("");
  const bad = text.trim() === "" || tooLong(text, LONGEST.question);
  const form = useEscape(text !== "");
  const start = (event: FormEvent) => {
    event.preventDefault();
    if (bad) return;
    const id = freshId("q");
    if (held.edit([{ do: "open", id, text }])) onShow(id);
  };
  return (
    <>
      <form ref={form} className="eb-new" onSubmit={start}>
        <label htmlFor="eb-question">What do you need to decide or work out?</label>
        <div className="eb-line">
          <input id="eb-question" className="wsp-field" placeholder="Which… or why did…" value={text} onChange={(event) => setText(event.target.value)} />
          <Button type="submit" look="primary" disabled={bad}>
            Start
          </Button>
        </div>
        <TooLong text={text} most={LONGEST.question} />
        <p className="eb-soft">List the possible answers, weigh the evidence for each, and see what the choice depends on.</p>
      </form>
      <Said held={held} />
      {questions.length === 0 ? null : (
        <ul className="eb-list" aria-label="Your questions">
          {questions.map((question) => (
            <li key={question.id}>
              <button type="button" onClick={() => onShow(question.id)}>
                <span className="eb-list-text">{question.text}</span>
                <span className="eb-soft" data-again={overtaken(question) !== "" || undefined}>
                  {stands(question)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {questions.length === 0 ? <Sample openTeammate={openTeammate} /> : null}
    </>
  );
}

/** Where a question stands, in one line. */
function stands(question: Question): string {
  const changed = overtaken(question);
  if (changed !== "") return changed;
  if (question.decision !== null) return `Decided: ${question.answers.find((one) => one.id === question.decision!.answer)!.text}`;
  return verdict(question);
}

/** The made-up question on the first screen. */
function Sample({ openTeammate }: Pick<WorkstationLinks, "openTeammate">) {
  const held = useSampleBoard(SAMPLE);
  const [hidden, setHidden] = useKept("evidence-board.sample", "shown");
  if (hidden !== "shown") {
    return (
      <Button look="quiet" className="eb-start" onClick={() => setHidden("shown")}>
        Show the sample
      </Button>
    );
  }
  return (
    <section className="eb-sample" aria-label="Sample">
      <p className="wsp-note">
        <span>
          <strong>Sample, with made-up data.</strong> Analyst doubts the first piece of evidence. Set it aside and see what happens to the answer.
        </span>
        <Button look="quiet" onClick={() => setHidden("hidden")}>
          Hide sample
        </Button>
      </p>
      <QuestionView held={held} question={held.board.questions[0]!} sample openTeammate={openTeammate} />
    </section>
  );
}
