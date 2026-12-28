/** Bring in a questionnaire to answer, or a finished one whose answers belong in the library. */
import { useEffect, useId, useMemo, useState } from "react";
import { useAct } from "./api";
import type { Home } from "./shapes";
import { Field, plural, useDoing } from "./bits";
import { readWorkbook, toBase64 } from "./files";
import type { Go } from "./places";
import { type Columns, isDay, later, LONGEST, MOST } from "./rules";
import { Button } from "./shared/parts";
import { newId } from "./shared/page";
import { findColumns, headerAt, looseOf, parseCsv, parsePasted, questionsOf, type Read, type Rows, isTooLarge, TALLEST, WIDEST } from "./table";

interface Sheet extends Read {
  readonly columns: Columns;
  readonly on: boolean;
}
const LARGEST_FILE = 4 * 1024 * 1024;
const letter = (column: number): string => (column < 26 ? "" : String.fromCharCode(64 + Math.floor(column / 26))) + String.fromCharCode(65 + (column % 26));
/** With several sheets, a heading alone could stand on more than one. */
const headed = (sheet: string, section: string): string => [sheet, section].filter(Boolean).join(" · ").slice(0, 300);
/** A sheet is taken when it seems to hold questions; the user can take the others. */
const toSheets = (read: readonly Read[]): Sheet[] => {
  const found = read.flatMap((one) => {
    const rows = one.rows.slice(0, TALLEST).map((row) => row.slice(0, WIDEST));
    const columns = findColumns(rows);
    if (columns === undefined) return [];
    return [{ ...one, rows, columns, count: questionsOf(rows, columns, one.marks).length }];
  });
  // Where one sheet has a place for answers, the ones without are instructions and lists.
  const placed = found.some((one) => one.count > 0 && (one.columns.choice !== null || one.columns.answer !== null));
  return found.map(({ count, ...one }) => ({ ...one, on: count > 0 && (placed ? one.columns.choice !== null || one.columns.answer !== null : read.length === 1 || one.rows.some((row) => row[one.columns.question]?.includes("?"))) }));
};

/** What the user had chosen when they left to add a document first: it is there when they come back. */
interface Begun {
  readonly sheets: Sheet[];
  readonly book?: { name: string; bytes: Uint8Array };
  readonly name: string;
  readonly customer: string;
  readonly due: string;
}
let begun: Begun | undefined;
/** The name of a questionnaire that is chosen and not loaded yet. */
export const begunName = (): string | undefined => (begun === undefined ? undefined : begun.name || "Your questionnaire");

/** What was found takes the place of what was pasted, and is read from its start. */
const toStart = (head: HTMLElement | null) => {
  head?.scrollIntoView?.({ block: "nearest" });
};

export function Load({ into, home, refresh, go }: { into: "form" | "library"; home: Home; refresh: () => void; go: Go }) {
  const act = useAct();
  const { doing, run, setProblem, said } = useDoing();
  const was = into === "form" ? begun : undefined;
  const [text, setText] = useState("");
  const [sheets, setSheets] = useState<Sheet[] | undefined>(was?.sheets);
  /** The Excel file, to write the answers into. */
  const [book, setBook] = useState<Begun["book"]>(was?.book);
  const [name, setName] = useState(was?.name ?? "");
  const [customer, setCustomer] = useState(was?.customer ?? "");
  const [due, setDue] = useState(was?.due ?? "");
  const [owner, setOwner] = useState(home.library.owner);
  const [reviewBy, setReviewBy] = useState(later(home.today, home.library.months));
  const [over, setOver] = useState(false);
  const file = useId();
  useEffect(() => {
    if (into === "form") begun = sheets === undefined ? undefined : { sheets, book, name, customer, due };
  }, [into, sheets, book, name, customer, due]);

  const take = (read: readonly Read[], from: string) => {
    if (read.some((one) => isTooLarge(one.rows))) return setProblem(`This has more than ${WIDEST} columns or ${TALLEST.toLocaleString()} rows. Copy the part with the questions, and paste it here.`);
    const next = toSheets(read);
    if (next.length === 0) return setProblem("There is no text in this.");
    if (!next.some((one) => one.on)) next[0] = { ...next[0]!, on: true };
    setSheets(next);
    setName((was) => was || from);
    return undefined;
  };
  const open = (chosen: File | undefined) => {
    if (chosen === undefined) return;
    void run("read", async () => {
      const bare = chosen.name.replace(/\.\w+$/, "").slice(0, LONGEST.name);
      if (/\.xlsx$|\.xlsm$/i.test(chosen.name)) {
        const bytes = new Uint8Array(await chosen.arrayBuffer());
        take(await readWorkbook(bytes), bare);
        setBook({ name: chosen.name.slice(-300), bytes });
      }
      else if (/\.(csv|tsv|txt|md)$/i.test(chosen.name)) {
        const words = await chosen.text();
        setBook(undefined);
        take([{ name: bare, rows: /\.csv$/i.test(chosen.name) ? parseCsv(words) : parsePasted(words) }], bare);
      } else throw new Error("Choose an .xlsx or .csv file. From Word or a web page, copy the questions and paste them.");
    });
  };

  const asked = useMemo(() => (sheets ?? []).map((sheet) => ({ sheet, questions: sheet.on ? questionsOf(sheet.rows, sheet.columns, sheet.marks).map((one) => ({ ...one, section: headed((sheets ?? []).filter((other) => other.on).length > 1 ? sheet.name : "", one.section) })) : [] })), [sheets]);
  const answered = asked.flatMap(({ questions }) => questions.filter((one) => one.answer !== "" || one.choice !== null));
  const count = into === "form" ? asked.reduce((sum, one) => sum + one.questions.length, 0) : answered.length;
  const tooLong = asked.some(({ questions }) => questions.some((one) => one.question.length > LONGEST.question || (into === "library" && one.answer.length > LONGEST.answer)));

  const finish = () =>
    void run("load", async () => {
      if (into === "library") {
        const told = await act<{ added: number; there: number; differ: string[] }>("learn", {
          answers: answered.map((one) => ({ id: newId("a"), section: one.section, question: one.question, before: one.before, choice: one.choice, answer: one.answer })),
          owner,
          source: name,
          reviewBy,
        });
        refresh();
        if (told.differ.length === 0) return go({ at: "library" });
        setSheets(undefined);
        setText("");
        return setProblem(`Added ${told.added}. ${plural(told.differ.length, "question")} already had a different answer in the library, which was kept: ${told.differ.slice(0, 5).map((one) => `“${one}”`).join(", ")}${told.differ.length > 5 ? " and more" : ""}.`);
      }
      const id = newId("f");
      await act("load", {
        id,
        name: name.trim() || "Questionnaire",
        customer,
        due: isDay(due) ? due : null,
        file: book === undefined || book.bytes.length > LARGEST_FILE ? null : { name: book.name, data: toBase64(book.bytes) },
        tabs: asked.filter((one) => one.questions.length > 0).map(({ sheet, questions }) => ({ name: sheet.name.slice(0, LONGEST.name), columns: sheet.columns, loose: looseOf(sheet.rows, sheet.columns, sheet.marks, questions), rows: sheet.rows, questions: questions.map(({ row, section, question, before, also }) => ({ row, section, question, before, also })) })),
      });
      begun = undefined;
      refresh();
      // With nothing to look in, the look would only say so once per question.
      if (!home.library.sample && home.library.answers.length + home.library.documents.length > 0) {
        // The look runs on the server for as long as it takes. A refusal comes at once, and then the user should hear it.
        const going = act("look", { questionnaire: id });
        going.catch(() => undefined);
        await Promise.race([going, new Promise((done) => setTimeout(done, 600))]);
      }
      return go({ at: "form", id });
    });

  const title = into === "form" ? "Load a questionnaire" : "Load finished answers";
  if (sheets === undefined)
    return (
      <>
        <div className="qn-head">
          <h2>{title}</h2>
        </div>
        {into === "library" ? <p className="qn-quiet">Bring in a questionnaire you already answered. Its answers go into the library as approved, and fill the next one.</p> : null}
        {said}
        <div
          className="qn-drop"
          data-over={over ? "" : undefined}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            open(event.dataTransfer.files[0]);
          }}
        >
          <label htmlFor={`${file}-text`}>{into === "form" ? "Paste cells from a spreadsheet, or one question a line" : "Paste the question and answer columns from a spreadsheet"}</label>
          <textarea id={`${file}-text`} className="qn-field qn-paste" rows={8} value={text} onChange={(event) => setText(event.target.value)} />
          <div className="qn-actions">
            <Button look="primary" disabled={text.trim() === "" || doing !== undefined} onClick={() => (setBook(undefined), take([{ name: "Pasted", rows: parsePasted(text) }], ""))}>
              Continue
            </Button>
            <label className="qn-btn qn-file">
              {doing === "read" ? "Reading" : "Choose a file"}
              <input
                type="file"
                accept=".xlsx,.xlsm,.csv,.tsv,.txt"
                onChange={(event) => {
                  open(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </label>
            <small>Excel or CSV. You can drop a file here too.</small>
          </div>
        </div>
      </>
    );

  const set = (at: number, change: Partial<Sheet>) => setSheets(sheets.map((one, index) => (index === at ? { ...one, ...change } : one)));
  const sample = asked.flatMap((one) => one.questions).slice(0, 4);
  return (
    <>
      <div className="qn-head" ref={toStart}>
        <h2>{title}</h2>
      </div>
      {said}
      <div className="qn-grid">
        <Field label={into === "form" ? "Name" : "Where the answers come from"}>{(id) => <input id={id} className="qn-field" value={name} maxLength={LONGEST.name} placeholder={into === "form" ? "Vendor security review" : "Northwind review, March"} onChange={(event) => setName(event.target.value)} />}</Field>
        {into === "form" ? (
          <>
            <Field label="Customer">{(id) => <input id={id} className="qn-field" value={customer} maxLength={LONGEST.name} onChange={(event) => setCustomer(event.target.value)} />}</Field>
            <Field label="Due">{(id) => <input id={id} type="date" className="qn-field" value={due} onChange={(event) => setDue(event.target.value)} />}</Field>
          </>
        ) : (
          <>
            <Field label="Who owns them">{(id) => <input id={id} className="qn-field" value={owner} maxLength={LONGEST.name} placeholder="Priya, Security" onChange={(event) => setOwner(event.target.value)} />}</Field>
            <Field label="Review by">{(id) => <input id={id} type="date" className="qn-field" value={reviewBy} onChange={(event) => setReviewBy(event.target.value)} />}</Field>
          </>
        )}
      </div>
      <section className="qn-card" aria-label="Where the questions are">
        {sheets.map((sheet, at) => (
          <SheetLine key={at} sheet={sheet} many={sheets.length > 1} count={asked[at]!.questions.length} onChange={(change) => set(at, change)} />
        ))}
      </section>
      {sample.length === 0 ? null : (
        <section aria-label="First questions">
          <h3 className="qn-label">First questions</h3>
          <ol className="qn-plain qn-first">
            {sample.map((one, at) => (
              <li key={at}>
                <span>{one.question}</span>
                {into === "library" ? <span className="qn-quiet">{[one.choice, one.answer].filter(Boolean).join(". ") || "No answer, left out"}</span> : null}
              </li>
            ))}
          </ol>
        </section>
      )}
      {tooLong ? <p className="qn-warn">One of these cells is too long for a question or an answer. Check the columns.</p> : count > MOST.items ? <p className="qn-warn">One load can hold {MOST.items}. Take fewer sheets at a time.</p> : null}
      {into === "form" && book !== undefined && book.bytes.length > LARGEST_FILE ? <p className="qn-quiet">This file is over 4 MB, so the answers can’t be written into it. You can copy them back.</p> : null}
      {into === "form" && home.library.documents.length > 0 && !home.library.sample ? <p className="qn-quiet">What your library can’t answer goes to your team’s model, with your documents, for a draft.</p> : null}
      {into === "form" && (home.library.sample || home.library.documents.length + home.library.answers.length === 0) ? (
        <p className="qn-quiet">
          You have no documents of your own yet, so nothing will be drafted.{" "}
          <button type="button" className="qn-link" onClick={() => go({ at: "documents" })}>
            Add your documents first
          </button>
          , and come back to this, or load it now and add them after.
        </p>
      ) : null}
      <div className="qn-actions">
        <Button look="primary" disabled={count === 0 || count > MOST.items || tooLong || doing !== undefined || (into === "library" && !isDay(reviewBy))} onClick={finish}>
          {doing === "load" ? "Loading" : into === "form" ? `Load ${plural(count, "question")}` : `Approve and add ${plural(count, "answer")}`}
        </Button>
        <Button look="quiet" onClick={() => setSheets(undefined)}>
          Back
        </Button>
      </div>
    </>
  );
}

function SheetLine({ sheet, many, count, onChange }: { sheet: Sheet; many: boolean; count: number; onChange: (change: Partial<Sheet>) => void }) {
  const options = useMemo(() => columnNames(sheet.rows), [sheet.rows]);
  const pick = (label: string, key: keyof Columns) => (
    <Field label={label}>
      {(id) => (
        <select id={id} className="qn-field" disabled={!sheet.on} value={sheet.columns[key] ?? ""} onChange={(event) => onChange({ columns: { ...sheet.columns, [key]: event.target.value === "" ? null : Number(event.target.value) } })}>
          {key === "question" ? null : <option value="">None</option>}
          {options.map((name, column) => (
            <option key={column} value={column}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
  const picks = (
    <div className="qn-grid">
      {pick("Questions", "question")}
      {pick("Yes/No", "choice")}
      {pick("Answers", "answer")}
    </div>
  );
  const places = [sheet.columns.choice, sheet.columns.answer].filter((one) => one !== null);
  // The headings name a place for answers that isn't chosen, so its cells would go back empty.
  const named = useMemo(() => findColumns(sheet.rows), [sheet.rows]);
  const missed = [named?.choice, named?.answer].filter((one): one is number => typeof one === "number" && one !== sheet.columns.question && !places.includes(one));
  const words = !sheet.on ? "Left out" : count === 0 ? "No questions in this column" : plural(count, "question");
  return (
    <div className="qn-sheet">
      <div className="qn-sheet-name">
        {many ? (
          <label>
            <input type="checkbox" checked={sheet.on} onChange={(event) => onChange({ on: event.target.checked })} /> {sheet.name}
          </label>
        ) : (
          <strong>Found</strong>
        )}
        <span>{words}</span>
      </div>
      {!sheet.on || missed.length === 0 ? null : <p className="qn-warn">{missed.map((one) => `“${options[one]}”`).join(" and ")} {missed.length === 1 ? "looks" : "look"} like a place for answers, and will go back empty.</p>}
      {options.length < 2 || !sheet.on ? null : many ? (
        <details className="qn-more">
          <summary>
            Questions in {letter(sheet.columns.question)}, {places.length === 0 ? "no column for answers" : `answers in ${places.map(letter).join(" and ")}`}
          </summary>
          {picks}
        </details>
      ) : (
        picks
      )}
    </div>
  );
}
/** Each column by its letter and its first words. */
function columnNames(rows: Rows): string[] {
  const heading = rows[headerAt(rows)];
  const width = Math.max(...rows.map((row) => row.length));
  return Array.from({ length: width }, (_, column) => {
    const words = heading?.[column] || rows.find((row) => (row[column] ?? "") !== "")?.[column] || "empty";
    return `${letter(column)}: ${words.length > 40 ? `${words.slice(0, 39)}…` : words}`;
  });
}
