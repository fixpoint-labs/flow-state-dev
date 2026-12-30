/** The table itself, and the same answers as a list for a narrow window. */
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { answerOf, type Document, NO_CELL, type Question, shown, type Spot, type State, stateOf } from "./rules";
import type { Beside, Order } from "./table-view";

const STATE_NAME: Record<State["kind"], string> = { open: "not answered yet", reading: "being read", failed: "not answered", unchecked: "not checked", look: "needs a look", checked: "checked" };

export const Tick = () => (
  <svg className="dt-tick" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);
/** Why an answer is marked, for the pointer. */
const whyOf = (state: State): string | undefined => (state.kind === "look" || state.kind === "failed" ? state.why : undefined);

/** An answer as it stands in the table: its words, and one mark for what it counts as. */
function Answer({ document, question, state }: { document: Document; question: Question; state: State }) {
  const cell = document.cells[question.id] ?? NO_CELL;
  const answer = answerOf(cell);
  const old = state.kind === "open" || state.kind === "reading" || state.kind === "failed";
  return (
    <span className="dt-answer" data-state={state.kind} data-old={(old && answer !== undefined) || undefined} data-kind={question.kind}>
      {state.kind === "failed" ? (
        <span className="dt-failed">Couldn't be read</span>
      ) : state.kind === "reading" ? (
        <span className="dt-wait" />
      ) : answer === undefined ? (
        <span className="dt-none">–</span>
      ) : answer === null ? (
        <span className="dt-none">Not stated</span>
      ) : (
        <span className="dt-words">{shown(answer, question.kind)}</span>
      )}
      {state.kind === "checked" ? (
        <Tick />
      ) : state.kind === "look" ? (
        <i className="dt-dot" aria-hidden="true" />
      ) : null}
      <span className="wsp-hidden">, {STATE_NAME[state.kind]}</span>
    </span>
  );
}

/** Taking a document out loses its answers, so it is asked twice. */
function Remove({ name, onRemove }: { name: string; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const kept = useRef(false);
  // Keeping it gives the keyboard back to the button that asked.
  useEffect(() => {
    if (!asking && kept.current) opener.current?.focus();
    kept.current = asking;
  }, [asking]);
  return asking ? (
    <span className="dt-actions" onBlur={(event) => event.currentTarget.contains(event.relatedTarget as Node | null) || setAsking(false)}>
      <Button look="danger" autoFocus aria-label={`Remove ${name} and its answers`} onClick={onRemove}>
        Remove with its answers
      </Button>
      <Button look="quiet" onClick={() => setAsking(false)}>
        Keep
      </Button>
    </span>
  ) : (
    <button ref={opener} type="button" className="dt-x" aria-label={`Remove ${name}`} title="Remove" onClick={() => setAsking(true)}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      </svg>
    </button>
  );
}

const about = (document: Document): string => [document.pages === null ? "" : document.pages === 1 ? "1 page" : `${document.pages} pages`, document.scans === 0 ? "" : document.scans === 1 ? "1 is a scan and can't be read" : `${document.scans} are scans and can't be read`].filter(Boolean).join(", ");

const NAME_WIDTH = 220;
/** How wide a column starts out, by what its answers look like. The table fills the space it has. */
const WIDTH: Record<Question["kind"], number> = { yesno: 150, date: 150, amount: 150, text: 210 };

type Shared = {
  readonly documents: readonly Document[];
  readonly questions: readonly Question[];
  readonly now: number;
  readonly onOpen: (spot: Spot) => void;
  /** Open a question's form. */
  readonly onQuestion: (question: string) => void;
  readonly onRemove: (document: string) => void;
};

export function Grid({ documents, questions, now, order, onOrder, open, onOpen, onQuestion, onRemove }: Shared & { readonly order: Order; readonly onOrder: (order: Order) => void; readonly open: Beside }) {
  const table = useRef<HTMLTableElement>(null);
  /** The one answer Tab stops at. Arrow keys move it. */
  const [at, setAt] = useState<readonly [number, number]>([0, 0]);
  const stop: readonly [number, number] = [Math.min(at[0], Math.max(0, documents.length - 1)), Math.min(at[1], Math.max(0, questions.length - 1))];
  // Checking moves from answer to answer by itself, so the table follows, clear of its fixed row and column.
  const chosenAt = open?.kind === "answer" ? `${open.spot.document} ${open.spot.question}` : undefined;
  useEffect(() => {
    const cell = table.current?.querySelector<HTMLElement>("[data-chosen]");
    const box = table.current?.parentElement;
    if (chosenAt === undefined || cell == null || box == null) return;
    const side = table.current!.querySelector<HTMLElement>(".dt-doc")!;
    // Stops where a column starts, so no column is cut in half beside the names.
    const starts = [...cell.parentElement!.children].slice(1).map((one) => (one as HTMLElement).offsetLeft - side.offsetWidth);
    const needed = cell.offsetLeft + cell.offsetWidth - box.clientWidth;
    const inView = cell.offsetLeft >= box.scrollLeft + side.offsetWidth && needed <= box.scrollLeft;
    const across = inView ? box.scrollLeft : (starts.find((start) => start >= needed) ?? cell.offsetLeft - side.offsetWidth);
    const down = cell.offsetTop < box.scrollTop + side.offsetHeight ? cell.offsetTop - side.offsetHeight : Math.max(box.scrollTop, cell.offsetTop + cell.offsetHeight - box.clientHeight);
    box.scrollTo?.({ left: across, top: down });
  }, [chosenAt]);
  const move = (event: KeyboardEvent, line: number, column: number) => {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Home: [0, -column], End: [0, questions.length] }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = [Math.max(0, Math.min(documents.length - 1, line + step[0]!)), Math.max(0, Math.min(questions.length - 1, column + step[1]!))] as const;
    setAt(next);
    table.current?.querySelector<HTMLElement>(`[data-at="${next[0]} ${next[1]}"]`)?.focus();
  };
  /** Up, then down, then the order they were added in. */
  const turn = (by: string) => onOrder(order?.by !== by ? { by, down: false } : order.down ? null : { by, down: true });
  const sortOf = (by: string) => (order?.by !== by ? "none" : order.down ? "descending" : "ascending");
  const sorter = (by: string, name: string, words: string) => (
    <button type="button" className="dt-sort" data-sort={sortOf(by)} aria-label={`Sort by ${name}`} title="Sort" onClick={() => turn(by)}>
      <span>{words}</span>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 3v10M4.5 9.5L8 13l3.5-3.5" />
      </svg>
    </button>
  );
  return (
    <div className="dt-scroll">
      <table ref={table} className="dt-grid" role="grid" aria-label="Answers" style={{ width: `max(100%, ${NAME_WIDTH + questions.reduce((sum, question) => sum + WIDTH[question.kind], 0)}px)` }}>
        <colgroup>
          <col className="dt-col-name" style={{ width: NAME_WIDTH }} />
          {questions.map((question) => (
            <col key={question.id} style={{ width: WIDTH[question.kind] }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="dt-doc" aria-sort={sortOf("")}>
              <span className="dt-head">
                {sorter("", "name", documents.length === 1 ? "1 document" : `${documents.length} documents`)}
              </span>
            </th>
            {questions.map((question) => (
              <th key={question.id} scope="col" aria-sort={sortOf(question.id)} data-kind={question.kind}>
                <span className="dt-head">
                  {sorter(question.id, question.text, question.text)}
                  <button type="button" className="dt-x" data-question={question.id} aria-label={`Change the question ${question.text}`} title="Change the question" onClick={() => onQuestion(question.id)}>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3 13l.6-2.6L10.7 3.3a1.4 1.4 0 0 1 2 2L5.6 12.4z" />
                    </svg>
                  </button>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {documents.map((document, line) => (
            <tr key={document.id}>
              <th scope="row" className="dt-doc">
                <span className="dt-doc-in">
                  <span className="dt-doc-words">
                    <span className="dt-doc-name" title={document.name}>
                      {document.name}
                    </span>
                    {about(document) === "" ? null : <span className="dt-doc-about">{about(document)}</span>}
                  </span>
                  <Remove name={document.name} onRemove={() => onRemove(document.id)} />
                </span>
              </th>
              {questions.map((question, column) => {
                const state = stateOf(document, question, now);
                const chosen = open?.kind === "answer" && open.spot.document === document.id && open.spot.question === question.id;
                return (
                  <td key={question.id} data-chosen={chosen || undefined} data-look={state.kind === "look" || undefined}>
                    <button
                      type="button"
                      className="dt-cell"
                      data-at={`${line} ${column}`}
                      data-cell={`${document.id} ${question.id}`}
                      title={whyOf(state)}
                      tabIndex={stop[0] === line && stop[1] === column ? 0 : -1}
                      aria-pressed={chosen}
                      onFocus={() => setAt([line, column])}
                      onKeyDown={(event) => move(event, line, column)}
                      onClick={() => onOpen({ document: document.id, question: question.id })}
                    >
                      <Answer document={document} question={question} state={state} />
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Stack({ documents, questions, now, onOpen, onQuestion, onRemove }: Shared) {
  return (
    <div className="dt-scroll dt-stack">
      {documents.map((document) => (
        <section key={document.id} aria-label={document.name}>
          <header className="dt-doc-in">
            <span className="dt-doc-words">
              <h3 className="dt-doc-name">{document.name}</h3>
              {about(document) === "" ? null : <span className="dt-doc-about">{about(document)}</span>}
            </span>
            <Remove name={document.name} onRemove={() => onRemove(document.id)} />
          </header>
          {questions.map((question) => (
            <button key={question.id} type="button" className="dt-line" data-cell={`${document.id} ${question.id}`} onClick={() => onOpen({ document: document.id, question: question.id })}>
              <span className="dt-line-question">{question.text}</span>
              <Answer document={document} question={question} state={stateOf(document, question, now)} />
            </button>
          ))}
        </section>
      ))}
      <details className="dt-questions">
        <summary>Change a question</summary>
        {questions.map((question) => (
          <Button key={question.id} look="quiet" data-question={question.id} onClick={() => onQuestion(question.id)}>
            {question.text}
          </Button>
        ))}
      </details>
    </div>
  );
}
