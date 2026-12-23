/** Give the answers back: in the customer's own Excel file, as cells to paste, or as CSV. Only approved answers go. */
import { useState } from "react";
import { useAct, useOriginal } from "./api";
import { copyText, download, plural, useDoing } from "./bits";
import { fromBase64 } from "./files";
import { fillWorkbook, type Left } from "./fill-workbook";
import type { Questionnaire, Standing, Tally } from "./rules";
import { Button } from "./shared/parts";
import { columnsOf, fillRows, joined, outOf, placed, toCsv } from "./table";

/** Where to paste, counted from the question: true wherever in a sheet the form stands. */
function cellFrom(question: number, to: number | null): string {
  if (to === null) return "an empty cell on the same row as";
  const by = Math.abs(to - question);
  return by === 1 && to > question ? "the cell beside" : `the cell ${plural(by, "column")} to the ${to > question ? "right" : "left"} of`;
}

export function GiveBack({ it, count, standings, refresh }: { it: Questionnaire; count: Tally; standings: ReadonlyMap<string, Standing>; refresh: () => void }) {
  const act = useAct();
  const original = useOriginal();
  const { doing, run, said } = useDoing();
  const [copied, setCopied] = useState<string>();
  /** The column the copied cells belong in; null when the form has none for them. */
  const [to, setTo] = useState<number | null>(null);
  /** What the filled-in file left for the user; undefined before there is one. */
  const [left, setLeft] = useState<readonly Left[]>();
  const sent = it.sentAt !== null;
  const items = sent ? it.items.map((item) => ({ ...item, choice: item.sent?.choice ?? null, answer: item.sent?.answer ?? "" })) : it.items;
  const going = items.filter((item) => (sent ? item.answer !== "" || item.choice !== null : standings.get(item.id) === "ready")).length;
  const outFor = (tab: number) => outOf(items.filter((item) => item.tab === tab), (item) => sent || standings.get(item.id) === "ready");
  const blank = count.total - going;
  const fill = async () => {
    const { file } = await original(it.id);
    if (file === null) throw new Error("The file isn’t here any more. Copy the answers instead.");
    const made = await fillWorkbook(
      fromBase64(file),
      it.tabs.map((tab, at) => ({ ...tab, out: outFor(at) })),
    );
    const [, name, type] = /^(.*)\.(xls[xm])$/i.exec(it.file!) ?? [undefined, it.name, "xlsx"];
    download(`${name} - answered`, made.bytes, type!.toLowerCase() as "xlsx");
    setLeft(made.left);
  };
  const done = copied !== undefined || left !== undefined;
  return (
    <section className="qn-card qn-stack" aria-labelledby="qn-give">
      <h3 id="qn-give">{sent ? "What was sent" : blank === 0 ? `All ${count.total} answers are approved` : `${going} of ${count.total} answers are approved`}</h3>
      {blank === 0 ? null : <p className="qn-quiet">{sent ? `${plural(blank, "question")} went out blank.` : `The other ${blank} ${blank === 1 ? "is" : "are"} left blank. Nothing goes out that you haven’t approved.`}</p>}
      {said}
      {it.file === null ? null : (
        <div className="qn-stack">
          <div className="qn-actions">
            <Button look={left === undefined && !sent ? "primary" : undefined} disabled={doing !== undefined || going === 0} onClick={() => void run("file", fill)}>
              {doing === "file" ? "Filling in" : "Download the filled-in Excel file"}
            </Button>
            <small>Your customer’s own file with the answers in it. Nothing else in it changes.</small>
          </div>
          <div role="status">{left === undefined ? null : <Done left={left} />}</div>
        </div>
      )}
      {it.tabs.map((tab, at) => {
        const out = outFor(at);
        if (out.length === 0) return null;
        const first = it.items.find((item) => item.tab === at)!.question;
        const cellsOf = (one: (typeof out)[number]) => placed(one, tab.columns, tab.loose);
        const beside = tab.columns.choice !== null && tab.columns.answer === tab.columns.choice + 1;
        const copy = (what: string, column: number | null, cells: (one: (typeof out)[number]) => readonly string[]) => (
          <Button
            key={what}
            look={it.file === null && copied === undefined && !sent ? "primary" : undefined}
            disabled={going === 0}
            onClick={() =>
              void run("copy", async () => {
                await copyText(columnsOf(out, cells));
                setCopied(`${at} ${what}`);
                setTo(column);
              })
            }
          >
            {copied === `${at} ${what}` ? "Copied" : `Copy ${what}`}
          </Button>
        );
        return (
          <div key={at} className="qn-stack">
            {it.tabs.length > 1 ? <strong>{tab.name}</strong> : null}
            <div className="qn-actions">
              {tab.columns.choice === null
                ? copy("answers", tab.columns.answer, (one) => [joined(one)])
                : beside
                  ? copy("both columns", tab.columns.choice, (one) => [cellsOf(one).choice, cellsOf(one).answer])
                  : [copy("the Yes/No column", tab.columns.choice, (one) => [cellsOf(one).choice]), copy("the answers column", tab.columns.answer, (one) => [cellsOf(one).answer])]}
              <Button disabled={doing !== undefined || going === 0} onClick={() => void run("csv", async () => {
                    download(it.tabs.length > 1 ? `${it.name} ${tab.name}` : it.name, toCsv(fillRows((await original(it.id)).tabs[at] ?? [], tab.columns, tab.loose, out)));
                    setCopied(`${at}`);
                  })}>
                Download CSV
              </Button>
            </div>
            <small role="status">{copied?.startsWith(`${at} `) ? `Copied, a row for each row of the form. Click ${cellFrom(tab.columns.question, to)} “${first.length > 70 ? `${first.slice(0, 69)}…` : first}” and paste.` : ""}</small>
          </div>
        );
      })}
      {sent ? null : (
        <div className="qn-actions qn-send">
          <Button look={done ? "primary" : undefined} disabled={doing !== undefined || going === 0} onClick={() => void run("send", async () => (await act("send", { questionnaire: it.id }), refresh()))}>
            Mark as sent
          </Button>
          <small>Keeps what you sent as it is, and tells you if a library answer in it changes later.</small>
        </div>
      )}
    </section>
  );
}

const WHY = {
  list: "Your answer isn’t one of the choices in the drop-down there, so pick one yourself. Your words are in the column for comments.",
  formula: "The form works these out itself, so your answer isn’t in them.",
  merged: "One cell there covers several questions, so your answers aren’t in it.",
} as const;
const some = (cells: readonly string[]): string => cells.slice(0, 12).join(", ") + (cells.length > 12 ? ` and ${cells.length - 12} more` : "");
/** The file is made, and what it needs from the user before it goes out. */
function Done({ left }: { left: readonly Left[] }) {
  if (left.length === 0) return <small>Downloaded. Open it and look it over before you send it.</small>;
  return (
    <div className="qn-warn">
      <p>Downloaded. {plural(left.length, "cell")} in it still {left.length === 1 ? "needs" : "need"} you:</p>
      <ul>
        {(Object.keys(WHY) as Left["why"][]).flatMap((why) => {
          const cells = left.filter((one) => one.why === why);
          if (cells.length === 0) return [];
          const sheets = [...new Set(cells.map((one) => one.sheet))];
          return [
            <li key={why}>
              {sheets.map((sheet) => `${sheet}: ${some(cells.filter((one) => one.sheet === sheet).map((one) => one.cell))}`).join("; ")}. {WHY[why]}
            </li>,
          ];
        })}
      </ul>
    </div>
  );
}
