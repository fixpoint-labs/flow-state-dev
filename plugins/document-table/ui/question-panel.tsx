/** Writing a question: a first set to pick from, a new one, or a change to one the table already asks. */
import { useEffect, useRef, useState } from "react";
import type { Held } from "./api";
import { KIND_NAME, type Kind, KINDS, LONGEST, type Question } from "./rules";
import { Button, Problem } from "./shared/parts";
import { errorText } from "./shared/page";

type Asked = { readonly text: string; readonly kind: Kind };

export function QuestionPanel({
  question,
  questions,
  documents,
  ready,
  change,
  onClose,
}: {
  /** The question to change. None: write a new one. */
  question?: Question;
  questions: readonly Question[];
  documents: number;
  /** All files are in. Suggestions look at them, so they wait for that. */
  ready: boolean;
  change: Held["change"];
  onClose?: () => void;
}) {
  const [text, setText] = useState(question?.text ?? "");
  const [kind, setKind] = useState<Kind>(question?.kind ?? "text");
  const [suggested, setSuggested] = useState<readonly Asked[]>();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"suggest" | "save">();
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const first = questions.length === 0;

  const suggest = async () => {
    setBusy("suggest");
    setProblem(undefined);
    try {
      const there = new Set(questions.map((one) => one.text.toLowerCase()));
      const found = (await change.suggest()).filter((one, at, all) => !there.has(one.text.toLowerCase()) && one.text.length <= LONGEST.question && all.findIndex((other) => other.text.toLowerCase() === one.text.toLowerCase()) === at).slice(0, 6);
      setSuggested(found);
      setPicked(new Set(found.map((one) => one.text)));
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(undefined);
    }
  };
  // A table with documents and no questions gets a first set by itself, once.
  const offered = useRef(false);
  useEffect(() => {
    if (!first || !ready || offered.current) return;
    offered.current = true;
    void suggest();
  }, [first, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (work: () => Promise<unknown>) => {
    setBusy("save");
    setProblem(undefined);
    try {
      await work();
      setText("");
      setSuggested(undefined);
      onClose?.();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(undefined);
    }
  };
  const chosen = (suggested ?? []).filter((one) => picked.has(one.text));
  const typed = text.trim() !== "";
  return (
    <aside
      className="dt-panel"
      aria-label={question === undefined ? "Ask a question" : "Change a question"}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || onClose === undefined) return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dt-ask">
        <div className="dt-panel-where">
          <h3>{question !== undefined ? "Change the question" : first ? "What do you want to know?" : "Ask a question"}</h3>
          {onClose === undefined ? null : (
            <Button look="quiet" onClick={onClose} aria-label="Close this question">
              Close
            </Button>
          )}
        </div>
        {problem === undefined ? null : <Problem onRetry={busy === undefined && first && suggested === undefined && !typed ? () => void suggest() : undefined}>{problem}</Problem>}
        {suggested !== undefined && suggested.length > 0 ? (
          <form
            className="dt-suggested"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => change.ask(chosen));
            }}
          >
            <p className="dt-hint">Suggested from your documents. Untick what you don't need.</p>
            {suggested.map((one) => (
              <label key={one.text}>
                <input
                  type="checkbox"
                  checked={picked.has(one.text)}
                  onChange={(event) => setPicked((now) => new Set(event.target.checked ? [...now, one.text] : [...now].filter((other) => other !== one.text)))}
                />
                <span>{one.text}</span>
                <span className="dt-kind">{KIND_NAME[one.kind]}</span>
              </label>
            ))}
            <Button type="submit" look={typed ? undefined : "primary"} disabled={chosen.length === 0 || busy !== undefined}>
              {chosen.length === 1 ? "Ask this question" : `Ask these ${chosen.length} questions`}
            </Button>
          </form>
        ) : busy === "suggest" || (first && !ready) ? (
          <p className="dt-hint dt-working" role="status">
            {ready ? "Looking for good questions in your documents" : "Adding your documents"}
          </p>
        ) : null}
        <form
          className="dt-own"
          onSubmit={(event) => {
            event.preventDefault();
            if (typed) void run(() => (question === undefined ? change.ask([{ text, kind }]) : change.edit(question.id, { text, kind })));
          }}
        >
          <label className="dt-own-label">
            {question !== undefined ? "Question" : suggested !== undefined ? "Or write your own" : "Question"}
            <textarea
              className="dt-field"
              rows={2}
              autoFocus={!first}
              maxLength={LONGEST.question}
              placeholder="What is the notice period?"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form!.requestSubmit();
              }}
            />
          </label>
          <fieldset className="dt-kinds">
            <legend>Answer as</legend>
            {KINDS.map((one) => (
              <label key={one} data-on={kind === one || undefined}>
                <input type="radio" name="kind" className="dt-hidden" checked={kind === one} onChange={() => setKind(one)} />
                {KIND_NAME[one]}
              </label>
            ))}
          </fieldset>
          <span className="dt-actions">
            <Button type="submit" look={typed ? "primary" : undefined} disabled={!typed || busy !== undefined}>
              {question === undefined ? `Ask ${documents === 1 ? "the document" : `all ${documents} documents`}` : "Save and read again"}
            </Button>
            {question !== undefined || first || suggested !== undefined ? null : (
              <Button look="quiet" disabled={busy !== undefined} onClick={() => void suggest()}>
                Suggest some
              </Button>
            )}
            {question === undefined ? null : removing ? (
              <>
                <Button look="danger" autoFocus onClick={() => void run(() => change.removeQuestion(question.id))}>
                  Remove it and its answers
                </Button>
                <Button look="quiet" onClick={() => setRemoving(false)}>
                  Keep
                </Button>
              </>
            ) : (
              <Button look="quiet" onClick={() => setRemoving(true)}>
                Remove
              </Button>
            )}
          </span>
          {question === undefined ? null : <p className="dt-hint">New words are read again in every document. Answers you checked stay, marked for another look.</p>}
        </form>
      </div>
    </aside>
  );
}
