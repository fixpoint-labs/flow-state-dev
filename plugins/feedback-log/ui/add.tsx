/** Adding feedback: pasted text, or a CSV file with its columns named. */
import { type DragEvent, useMemo, useRef, useState } from "react";
import { dayWords, many, today, useAdd, useLog } from "./api";
import { type Columns, type Field, FIELDS, guessColumns, parseCsv, toEntries } from "./csv";
import { clip, dayOf, MOST } from "./rules";
import { errorText, newId } from "./shared/page";
import { Button, Problem } from "./shared/parts";

const DRAFT = "feedback-log.draft";
const LABEL: Readonly<Record<Field, string>> = { text: "What they said", customer: "Company or customer", person: "Person", email: "Email", date: "Date" };

export function AddFeedback({ onDone }: { onDone: () => void }) {
  const [how, setHow] = useState<"paste" | "csv">("paste");
  const [file, setFile] = useState<{ name: string; rows: string[][] }>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const add = useAdd();
  const id = useRef(newId("source"));
  const send: Send = async (source, entries) => {
    setBusy(true);
    setProblem(undefined);
    try {
      // The same id when it is tried again, in case it was kept and only the answer got lost.
      await add({ ...source, id: id.current }, entries);
      if (source.kind === "paste") localStorage.removeItem(DRAFT);
      onDone();
    } catch (error) {
      setProblem(errorText(error));
      setBusy(false);
    }
  };
  const take = async (picked: File | undefined) => {
    if (picked === undefined) return;
    setProblem(undefined);
    try {
      if (picked.size > 5_000_000) throw new Error("That file is over 5 MB. Split it, and add the parts one by one.");
      const rows = parseCsv(decode(await picked.arrayBuffer()));
      if (rows.length < 2) throw new Error("That file has no rows under its header.");
      id.current = newId("source");
      setFile({ name: picked.name, rows });
      setHow("csv");
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    void take(event.dataTransfer.files[0]);
  };
  return (
    <div className="fl-add" onDragOver={(event) => event.preventDefault()} onDrop={drop}>
      <header>
        <h2>Add feedback</h2>
        <div className="fl-switch" role="group" aria-label="How">
          <button type="button" aria-pressed={how === "paste"} onClick={() => setHow("paste")}>
            Paste text
          </button>
          <button type="button" aria-pressed={how === "csv"} onClick={() => setHow("csv")}>
            CSV file
          </button>
        </div>
      </header>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {how === "paste" ? <Paste busy={busy} onSend={send} /> : file === undefined ? <Pick onPick={take} /> : <Mapped key={id.current} file={file} busy={busy} onSend={send} onOther={() => setFile(undefined)} />}
    </div>
  );
}
type Send = (source: { title: string; kind: "paste" | "csv" }, entries: ReturnType<typeof toEntries>) => Promise<void>;

function Paste({ busy, onSend }: { busy: boolean; onSend: Send }) {
  const { shown } = useLog();
  const [text, setText] = useState(() => localStorage.getItem(DRAFT) ?? "");
  const [customer, setCustomer] = useState("");
  const [date, setDate] = useState(today);
  const type = (next: string) => {
    setText(next);
    if (next.length < 200_000) localStorage.setItem(DRAFT, next);
  };
  return (
    <form
      className="fl-form"
      onSubmit={(event) => {
        event.preventDefault();
        // One paste can hold several notes, so the first one's words would name the others wrongly.
        const name = `Pasted ${dayWords(today())}`;
        const before = shown.sources.filter((one) => one.title.startsWith(name)).length;
        void onSend({ title: customer.trim() || (before === 0 ? name : `${name} (${before + 1})`), kind: "paste" }, [{ text, customer, person: "", email: "", date: dayOf(date) }]);
      }}
    >
      <label>
        Call notes, tickets, emails or survey answers
        <textarea className="fl-field" rows={11} value={text} autoFocus placeholder={"Acme, call with Dana\n“We’d use it daily if it exported to CSV.”"} onChange={(event) => type(event.target.value)} />
      </label>
      <div className="fl-pair">
        <label>
          Who is it from? <small>Leave empty if the text says</small>
          <input className="fl-field" value={customer} maxLength={120} list="fl-customers" onChange={(event) => setCustomer(event.target.value)} />
        </label>
        <label>
          When was it said? <small>Used where the text gives no day</small>
          <input className="fl-field" type="date" value={date} max={today()} onChange={(event) => setDate(event.target.value)} />
        </label>
      </div>
      <div className="fl-send">
        <Button type="submit" look="primary" disabled={busy || text.trim() === ""}>
          {busy ? "Adding" : "Find the requests"}
        </Button>
        <small>A model reads it. You review what it finds before anything counts.</small>
      </div>
    </form>
  );
}

function Pick({ onPick }: { onPick: (file: File | undefined) => Promise<void> }) {
  return (
    <label className="fl-drop">
      <strong>Choose a CSV file, or drop it here</strong>
      <span>An export from a help desk, a survey or a spreadsheet, with a header row.</span>
      <input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={(event) => void onPick(event.target.files?.[0])} />
    </label>
  );
}

function Mapped({ file, busy, onSend, onOther }: { file: { name: string; rows: string[][] }; busy: boolean; onSend: Send; onOther: () => void }) {
  const [columns, setColumns] = useState<Columns>(() => guessColumns(file.rows));
  const entries = useMemo(() => toEntries(file.rows, columns), [file, columns]);
  const heads = file.rows[0]!;
  const undated = columns.date === -1 ? 0 : entries.filter((one) => one.date === null).length;
  const over = entries.length > MOST.rows;
  return (
    <form
      className="fl-form"
      onSubmit={(event) => {
        event.preventDefault();
        void onSend({ title: file.name.replace(/\.\w+$/, ""), kind: "csv" }, entries);
      }}
    >
      <p>
        <strong>{file.name}</strong>, {many(entries.length, "row")} with text.{" "}
        <button type="button" className="fl-link" onClick={onOther}>
          Choose another
        </button>
      </p>
      <fieldset className="fl-columns">
        <legend>Which column is what?</legend>
        {FIELDS.map((field) => (
          <label key={field}>
            {LABEL[field]}
            <select className="fl-select" value={columns[field]} onChange={(event) => setColumns({ ...columns, [field]: Number(event.target.value) })}>
              {field === "text" ? null : <option value={-1}>None</option>}
              {heads.map((head, i) => (
                <option key={i} value={i}>
                  {head.trim() || `Column ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        ))}
      </fieldset>
      <div className="fl-preview" aria-label="The first rows">
        {entries.slice(0, 3).map((one, i) => (
          <div key={i}>
            <p className="fl-meta">
              <strong>{one.customer || one.person || one.email || "No name"}</strong>
              {one.customer === "" || one.person === "" ? null : <span>{one.person}</span>}
              <span>{one.date ?? "No date"}</span>
            </p>
            <p>{clip(one.text, 180)}</p>
          </div>
        ))}
      </div>
      {undated === 0 ? null : <p className="fl-flag">{many(undated, "date")} couldn’t be read for certain. Those rows are kept without a date, and out of the 30-day counts.</p>}
      {over ? <Problem>{`Add at most ${MOST.rows.toLocaleString("en")} rows at a time.`}</Problem> : null}
      <div className="fl-send">
        <Button type="submit" look="primary" disabled={busy || over || entries.length === 0}>
          {busy ? "Adding" : `Read ${many(entries.length, "row")}`}
        </Button>
        <small>Rows that are in the log already are skipped.</small>
      </div>
    </form>
  );
}
/** Most files are UTF-8. Older Excel ones aren't, and say so by breaking its rules. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
