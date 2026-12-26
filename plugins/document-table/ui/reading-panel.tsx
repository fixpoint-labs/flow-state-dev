/** An answer beside the document it came from, open at its words, and what the user makes of it. */
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { useOriginal, useText } from "./api";
import { answerOf, type Document, findAll, isCurrent, KIND_NAME, type Kind, NO_CELL, type Question, Refused, shown, stateOf } from "./rules";
import { Button, Loading, Problem } from "./shared/parts";
import { errorText } from "./shared/page";

const HINT: Record<Kind, string> = { text: "Leave it empty for not stated.", date: "Such as 1 Mar 2027. Empty for not stated.", amount: "Such as 12500 USD or 4.5%. Empty for not stated.", yesno: "Yes or no. Empty for not stated." };

export function ReadingPanel({
  document,
  question,
  now,
  left,
  more,
  onCheck,
  onKeep,
  onUncheck,
  onAgain,
  onNext,
  onClose,
}: {
  document: Document;
  question: Question;
  now: number;
  /** How many are left of this round, in words. */
  left: string;
  /** Whether any answer is left to check. */
  more: boolean;
  /** The answer is right, or, with `answer`, it is this instead. */
  onCheck: (answer?: string | null) => void;
  /** What the user had said still holds, whatever the new reading says. */
  onKeep: () => void;
  onUncheck: () => void;
  onAgain: () => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const cell = document.cells[question.id] ?? NO_CELL;
  const state = stateOf(document, question, now);
  const answer = answerOf(cell);
  const spot = `${document.id} ${question.id}`;
  const [typing, setTyping] = useState<{ spot: string; text: string; /** What was read when the user began. */ over: string }>();
  const [refusal, setRefusal] = useState<string>();
  const main = useRef<HTMLButtonElement>(null);
  const label = useId();
  const editing = typing?.spot === spot ? typing : undefined;
  const over = JSON.stringify([document.version, cell.reading?.asked, cell.reading?.answer]);
  /** What the user had said, when a new reading says something else. */
  const mine = state.kind === "look" && cell.check !== null && cell.check.read !== cell.reading?.answer ? cell.check.answer : undefined;
  const settled = state.kind === "unchecked" || state.kind === "look" || state.kind === "checked";
  // The keyboard goes where the next press belongs, so a run of right answers is a run of Enters.
  // The same after a change: the field that had the keyboard is gone.
  const changing = editing !== undefined;
  const before = useRef<{ spot: string; changing: boolean }>(undefined);
  useEffect(() => {
    setRefusal(undefined);
    const arrived = before.current?.spot === spot && before.current.changing === changing;
    before.current = { spot, changing };
    // An answer that comes in while the user types elsewhere leaves the keyboard there: the next space would check it unseen.
    if (arrived && globalThis.document.activeElement !== globalThis.document.body) return;
    if (!changing) main.current?.focus({ preventScroll: true });
  }, [spot, settled, changing]);

  const save = () => {
    // It would be stored as an answer to words the user hasn't seen.
    if (editing!.over !== over) {
      setTyping({ ...editing!, over });
      setRefusal(!isCurrent(cell, document, question) ? "The document or the question changed while you were typing, and it is being read again. Save again if yours still holds." : `This was read again while you were typing${answer === undefined ? "" : `, and now says: ${answer === null ? "Not stated" : shown(answer, question.kind)}`}. Save again if yours still holds.`);
      return;
    }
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
        // A key held down would go on pressing the next answer's button, and check answers nobody saw.
        if (event.repeat && (event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) return event.preventDefault();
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
          <Button look="quiet" onClick={onClose} aria-label="Close this answer">
            Close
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
            <input className="dt-field" autoFocus aria-label={`${KIND_NAME[question.kind]} answer`} aria-describedby={`${label}h`} value={editing.text} onChange={(event) => setTyping({ ...editing, text: event.target.value })} />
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
        {settled && cell.trouble !== null ? <p className="dt-why">Reading it again didn't work. This is the answer from before.</p> : null}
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
                <Button ref={main} look={more ? "primary" : undefined} onClick={more ? onNext : onClose}>
                  {more ? "Next to check" : "Back to the table"}
                </Button>
              ) : (
                <Button ref={main} look="primary" onClick={() => onCheck()}>
                  Looks right
                </Button>
              )}
              {mine === undefined ? null : <Button onClick={onKeep}>Keep {mine === null ? "not stated" : shown(mine, question.kind)}</Button>}
              <Button onClick={() => setTyping({ spot, over, text: answer === null || answer === undefined ? "" : shown(answer, question.kind) })}>Change</Button>
              {state.kind === "checked" ? <Button look="quiet" onClick={onUncheck}>Undo check</Button> : more ? <Button look="quiet" onClick={onNext}>Skip</Button> : null}
              <Button look="quiet" onClick={onAgain}>
                Read again
              </Button>
              {state.kind === "checked" ? null : <span className="dt-left">{left}</span>}
            </>
          ) : state.kind === "reading" ? null : (
            <Button ref={main} look="primary" onClick={onAgain}>
              {state.kind === "failed" ? "Try again" : "Read it now"}
            </Button>
          )}
        </div>
      </header>
      <Source document={document} at={settled ? (cell.reading?.at ?? null) : null} missing={settled && cell.reading?.answer === null} spot={spot} />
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

function Source({ document, at, missing, spot }: { document: Document; at: { start: number; end: number; page: number | null } | null; /** The answer is "not stated". */ missing: boolean; spot: string }) {
  const { value, failed, refresh } = useText(document.id);
  const openOriginal = useOriginal();
  const [problem, setProblem] = useState<string>();
  const mark = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const text = value?.text ?? undefined;
  // A place in another version of the document points nowhere.
  const place = value?.version === document.version ? at : null;
  const [words, setWords] = useState("");
  const [turn, setTurn] = useState(0);
  const found = useMemo(() => (text === undefined ? [] : findAll(text, words)), [text, words]);
  const searching = words.trim().length > 1;
  const marks = searching ? found : place === null ? [] : [place];
  const current = searching ? found[turn % Math.max(1, found.length)] : place;
  // Another answer is another search: the words looked for in the last document say nothing here.
  useEffect(() => setWords(""), [spot]);
  const pieces = useMemo(() => (text === undefined ? [] : piecesOf(text)), [text]);
  // Bring the words behind the answer, or the one being searched for, into sight.
  useEffect(() => {
    if (box.current === null) return;
    const to = mark.current;
    // Only this box moves: `scrollIntoView` would move the window's own frame too.
    box.current.scrollTop = to === null ? 0 : to.offsetTop - box.current.clientHeight / 3;
  }, [spot, text, current?.start]);
  return (
    <div className="dt-source">
      <div className="dt-source-bar">
        <span>{place !== null ? (place.page === null ? "Where it says so" : `Where it says so, page ${place.page}`) : missing ? "Nothing in it to point at. Search to make sure." : "The document"}</span>
        <form
          className="dt-find"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setTurn(turn + 1);
          }}
        >
          {searching ? <span role="status">{found.length === 0 ? "Not found" : `${(turn % found.length) + 1} of ${found.length}`}</span> : null}
          <input
            type="search"
            className="dt-field"
            placeholder="Find in document"
            aria-label="Find in document"
            value={words}
            onChange={(event) => {
              setWords(event.target.value);
              setTurn(0);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || words === "") return;
              // Clears the search. The answer stays open.
              event.preventDefault();
              event.stopPropagation();
              setWords("");
            }}
          />
        </form>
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
            const inside = marks.filter((one) => one.start < end && one.end > piece.start);
            const letters = piece.page === null ? piece.text.split("") : runOn(piece.text);
            const said = (start: number, stop?: number) => letters.slice(start, stop).join("");
            return (
              <div key={piece.start} className="dt-page">
                {piece.page === null ? null : <span className="dt-page-no">Page {piece.page}</span>}
                {piece.note !== "" ? (
                  <p className="dt-none">{piece.note}</p>
                ) : inside.length === 0 ? (
                  said(0).trim()
                ) : (
                  inside.map((one, index) => {
                    const from = Math.max(one.start - piece.start, 0);
                    const to = Math.min(one.end - piece.start, letters.length);
                    const before = said(index === 0 ? 0 : inside[index - 1]!.end - piece.start, from);
                    const last = index === inside.length - 1 ? said(to).trimEnd() : "";
                    return (
                      <Fragment key={one.start}>
                        {index === 0 ? before.trimStart() : before}
                        <mark ref={one.start === current?.start && one.start >= piece.start ? mark : undefined} data-current={one.start === current?.start || undefined}>
                          {said(from, to)}
                        </mark>
                        {last}
                      </Fragment>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
