/** An answer beside the document it came from, open at its words, and what the user makes of it. */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useOriginal, useText } from "./api";
import { answerOf, type Document, KIND_NAME, type Kind, NO_CELL, type Question, Refused, shown, stateOf } from "./rules";
import { Button, Loading, Problem } from "./shared/parts";
import { errorText } from "./shared/page";

const HINT: Record<Kind, string> = { text: "Leave it empty for not stated.", date: "Such as 1 Mar 2027. Empty for not stated.", amount: "Such as 12500 USD or 4.5%. Empty for not stated.", yesno: "Yes or no. Empty for not stated." };

export function ReadingPanel({
  document,
  question,
  now,
  left,
  look,
  onCheck,
  onUncheck,
  onAgain,
  onNext,
  onClose,
}: {
  document: Document;
  question: Question;
  now: number;
  /** How many answers are left to check, and how many of them are marked for a look. */
  left: number;
  look: number;
  /** The answer is right, or, with `answer`, it is this instead. */
  onCheck: (answer?: string | null) => void;
  onUncheck: () => void;
  onAgain: () => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const cell = document.cells[question.id] ?? NO_CELL;
  const state = stateOf(document, question, now);
  const answer = answerOf(cell);
  const spot = `${document.id} ${question.id}`;
  const [typing, setTyping] = useState<{ spot: string; text: string }>();
  const [refusal, setRefusal] = useState<string>();
  const main = useRef<HTMLButtonElement>(null);
  const label = useId();
  const editing = typing?.spot === spot ? typing : undefined;
  const settled = state.kind === "unchecked" || state.kind === "look" || state.kind === "checked";
  // The keyboard goes where the next press belongs, so a run of right answers is a run of Enters.
  // The same after a change: the field that had the keyboard is gone.
  const changing = editing !== undefined;
  useEffect(() => {
    setRefusal(undefined);
    if (!changing) main.current?.focus({ preventScroll: true });
  }, [spot, settled, changing]);

  const save = () => {
    try {
      onCheck(editing!.text.trim() === "" ? null : editing!.text);
      setTyping(undefined);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      setRefusal(error.message);
    }
  };
  return (
    <aside
      className="dt-panel"
      aria-labelledby={label}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        // Closes this, and leaves the table open.
        event.preventDefault();
        if (editing === undefined) onClose();
        else setTyping(undefined);
      }}
    >
      <header className="dt-panel-head">
        <div className="dt-panel-where">
          <span>{document.name}</span>
          <Button look="quiet" onClick={onClose}>
            Back
          </Button>
        </div>
        <h3 id={label}>{question.text}</h3>
        {editing === undefined ? (
          <p className="dt-panel-answer" data-none={answer === null || answer === undefined || undefined}>
            {state.kind === "reading" ? "Reading…" : answer === undefined ? "No answer yet" : answer === null ? "Not stated" : shown(answer, question.kind)}
          </p>
        ) : (
          <form
            className="dt-panel-form"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <input className="dt-field" autoFocus aria-label={`${KIND_NAME[question.kind]} answer`} aria-describedby={`${label}h`} value={editing.text} onChange={(event) => setTyping({ spot, text: event.target.value })} />
            <span id={`${label}h`} className="dt-hint">
              {refusal ?? HINT[question.kind]}
            </span>
          </form>
        )}
        {state.kind === "look" || state.kind === "failed" ? (
          <p className="dt-why">
            <i className="dt-dot" aria-hidden="true" />
            {state.why}
          </p>
        ) : state.kind === "checked" ? (
          <p className="dt-why">{state.changed ? `You changed this. It was read as ${cell.reading!.answer === null ? "not stated" : shown(cell.reading!.answer, question.kind)}.` : "You checked this."}</p>
        ) : null}
        <div className="dt-actions" key={spot}>
          {editing !== undefined ? (
            <>
              <Button look="primary" onClick={save}>
                Save answer
              </Button>
              <Button look="quiet" onClick={() => setTyping(undefined)}>
                Cancel
              </Button>
            </>
          ) : settled ? (
            <>
              {state.kind === "checked" ? (
                <Button ref={main} look={left > 0 ? "primary" : undefined} onClick={left > 0 ? onNext : onClose}>
                  {left > 0 ? "Next to check" : "Back to the table"}
                </Button>
              ) : (
                <Button ref={main} look="primary" onClick={() => onCheck()}>
                  Looks right
                </Button>
              )}
              <Button onClick={() => setTyping({ spot, text: answer === null || answer === undefined ? "" : shown(answer, question.kind) })}>Change</Button>
              {state.kind === "checked" ? <Button look="quiet" onClick={onUncheck}>Undo check</Button> : <Button look="quiet" onClick={onNext}>Skip</Button>}
              <Button look="quiet" onClick={onAgain}>
                Read again
              </Button>
              {state.kind === "checked" ? null : <span className="dt-left">{look === 0 ? `${left} left` : look === left ? `${look} to look at` : `${look} to look at, ${left - look} others`}</span>}
            </>
          ) : state.kind === "reading" ? null : (
            <Button ref={main} look="primary" onClick={onAgain}>
              {state.kind === "failed" ? "Try again" : "Read it now"}
            </Button>
          )}
        </div>
      </header>
      <Source document={document} at={settled ? (cell.reading?.at ?? null) : null} spot={spot} />
    </aside>
  );
}

type Piece = { readonly page: number | null; readonly note: string; readonly start: number; readonly text: string };
/** The document's words, page by page where it has pages. */
function piecesOf(text: string): Piece[] {
  const marks = [...text.matchAll(/^\[page (\d+)(: no text layer[^\]\n]*)?\]$/gm)];
  if (marks.length === 0) return [{ page: null, note: "", start: 0, text }];
  return marks.map((mark, index) => {
    const start = mark.index + mark[0].length;
    return { page: Number(mark[1]), note: mark[2] === undefined ? "" : "This page is a scan. Its words can't be read.", start, text: text.slice(start, marks[index + 1]?.index ?? text.length) };
  });
}

/**
 * A page's text as it reads, one entry per character. A PDF ends a line where the paper did; here such a
 * line runs on, and a word split over two is whole again. Places in the text stay what they were.
 */
function runOn(text: string): string[] {
  const out = text.split("");
  const longest = Math.max(...text.split("\n").map((line) => line.length));
  let start = 0;
  for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", start)) {
    const next = text[end + 1];
    if (end - start > longest * 0.75 && next !== undefined && next.trim() !== "") {
      const split = /[a-z]-$/.test(text.slice(start, end)) && /[a-z]/.test(next);
      out[end] = split ? "" : " ";
      if (split) out[end - 1] = "";
    }
    start = end + 1;
  }
  return out;
}

function Source({ document, at, spot }: { document: Document; at: { start: number; end: number; page: number | null } | null; spot: string }) {
  const { value, failed, refresh } = useText(document.id);
  const openOriginal = useOriginal();
  const [problem, setProblem] = useState<string>();
  const mark = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const text = value?.text ?? undefined;
  // A place in another version of the document points nowhere.
  const place = value?.version === document.version ? at : null;
  const pieces = useMemo(() => (text === undefined ? [] : piecesOf(text)), [text]);
  useEffect(() => {
    if (box.current === null) return;
    const to = mark.current;
    // Only this box moves: `scrollIntoView` would move the window's own frame too.
    box.current.scrollTop = to === null ? 0 : to.offsetTop - box.current.clientHeight / 3;
  }, [spot, text, place?.start]);
  return (
    <div className="dt-source">
      <div className="dt-source-bar">
        <span>{place === null ? "The document" : place.page === null ? "Where it says so" : `Where it says so, page ${place.page}`}</span>
        {document.file !== null && document.pages !== null ? (
          <Button
            look="quiet"
            onClick={() => {
              setProblem(undefined);
              openOriginal(document.file!, place?.page ?? null).catch((error) => setProblem(errorText(error)));
            }}
          >
            Open the PDF{place?.page == null ? "" : ` at page ${place.page}`}
          </Button>
        ) : null}
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {text === undefined ? (
        <div className="dt-pad">{failed === undefined ? <Loading label="Loading the document" /> : <Problem onRetry={refresh}>The document didn't load.</Problem>}</div>
      ) : (
        <div className="dt-text" ref={box} tabIndex={0} role="region" aria-label={`The words of ${document.name}`}>
          {pieces.map((piece) => {
            const end = piece.start + piece.text.length;
            const [from, to] = place === null ? [0, 0] : [Math.max(place.start, piece.start), Math.min(place.end, end)];
            const inside = place !== null && from < to;
            const first = inside && from === place.start;
            const letters = piece.page === null ? piece.text.split("") : runOn(piece.text);
            const words = (start: number, stop?: number) => letters.slice(start, stop).join("");
            return (
              <div key={piece.start} className="dt-page">
                {piece.page === null ? null : <span className="dt-page-no">Page {piece.page}</span>}
                {piece.note !== "" ? (
                  <p className="dt-none">{piece.note}</p>
                ) : inside ? (
                  <>
                    {words(0, from - piece.start).trimStart()}
                    <mark ref={first ? mark : undefined}>{words(from - piece.start, to - piece.start)}</mark>
                    {words(to - piece.start).trimEnd()}
                  </>
                ) : (
                  words(0).trim()
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
