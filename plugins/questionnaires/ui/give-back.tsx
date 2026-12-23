/** Give the answers back: in the customer's own Excel file, as cells to paste, or as CSV. Only approved answers go. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useAct, useOriginal } from "./api";
import { copyText, download, plural, useDoing } from "./bits";
import type { Shown } from "./form";
import { fromBase64 } from "./files";
import { fillWorkbook, letters, type Other } from "./fill-workbook";
import type { Questionnaire, Standing, Tally } from "./rules";
import { type Open, Settle } from "./settle";
import { Button } from "./shared/parts";
import { columnsOf, fillRows, joined, outOf, placed, toCsv } from "./table";

/** Where to paste, counted from the question: true wherever in a sheet the form stands. */
function cellFrom(question: number, to: number | null): string {
  if (to === null) return "an empty cell on the same row as";
  const by = Math.abs(to - question);
  return by === 1 && to > question ? "the cell beside" : `the cell ${plural(by, "column")} to the ${to > question ? "right" : "left"} of`;
}

export function GiveBack({ it, count, standings, refresh, onShow, onOpen }: { onShow: (which: Shown) => void; onOpen: (item: string) => void; it: Questionnaire; count: Tally; standings: ReadonlyMap<string, Standing>; refresh: () => void }) {
  const act = useAct();
  const original = useOriginal();
  const { doing, run, said } = useDoing();
  const [copied, setCopied] = useState<string>();
  /** The column the copied cells belong in; null when the form has none for them. */
  const [to, setTo] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const sent = it.sentAt !== null;
  const items = sent ? it.items.map((item) => ({ ...item, choice: item.sent?.choice ?? null, answer: item.sent?.answer ?? "" })) : it.items;
  const going = items.filter((item) => (sent ? item.answer !== "" || item.choice !== null : standings.get(item.id) === "ready")).length;
  const outFor = (tab: number) => outOf(items.filter((item) => item.tab === tab), (item) => sent || standings.get(item.id) === "ready");
  const blank = count.total + it.removed.length - going;
  const outs = it.tabs.map((_, at) => outFor(at));
  const file = useRef<Promise<Uint8Array>>(undefined);
  const fill = async () => {
    file.current ??= original(it.id).then((had) => {
      if (had.file === null) throw new Error("The file isn’t here any more. Copy the answers instead.");
      return fromBase64(had.file);
    });
    file.current.catch(() => (file.current = undefined));
    return fillWorkbook(
      await file.current,
      it.tabs.map((tab, at) => ({ ...tab, out: outs[at]! })),
    );
  };
  // Filled in as soon as this opens, so what the file will still need is said before it is downloaded.
  const [left, setLeft] = useState<{ open: readonly Open[]; others: readonly Other[] }>();
  const now = JSON.stringify(outs);
  const read = useMemo(
    () =>
      it.tabs.flatMap(({ columns, loose }, at) =>
        (JSON.parse(now) as typeof outs)[at]!.flatMap((one): Open[] => {
          if (columns.choice === null) return [];
          const { choice, answer } = placed(one, columns, loose);
          const open = (column: number, why: Open["why"]): Open[] => [{ at, row: one.row, why, cell: `${letters(column)}${one.row + 1}` }];
          if (choice === "" && answer !== "") return open(columns.choice, "choice");
          return one.choice !== null && answer === "" && columns.answer !== null ? open(columns.answer, "bare") : [];
        }),
      ),
    [it.tabs, now],
  );
  useEffect(() => {
    if (it.file === null) return undefined;
    let here = true;
    // Failing, it says so when the user asks for the file.
    fill().then(({ left: open, others }) => here && setLeft({ open, others }), () => undefined);
    return () => void (here = false);
  }, [it.id, it.file, now]);
  const save = async () => {
    const { bytes } = await fill();
    const [, name, type] = /^(.*)\.(xls[xm])$/i.exec(it.file!) ?? [undefined, it.name, "xlsx"];
    download(`${name} - answered`, bytes, type!.toLowerCase() as "xlsx");
    setSaved(true);
  };
  const ways = it.tabs.map((tab, at) => {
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
      });
  const done = copied !== undefined || saved;
  const open = it.file === null ? read : left && [...left.open, ...read.filter((one) => one.why === "bare")];
  return (
    <section className="qn-card qn-stack" aria-labelledby="qn-give">
      <h3 id="qn-give">{sent ? "What was sent" : blank === 0 ? `All ${count.total} answers are approved` : `${going} of ${count.total + it.removed.length} questions answered and approved`}</h3>
      {open === undefined ? null : <Settle it={it} count={count} left={open} others={left?.others ?? []} refresh={refresh} onShow={onShow} onOpen={onOpen} />}
      {blank === 0 || sent ? null : <p className="qn-quiet">Nothing goes out that you haven’t approved.</p>}
      {said}
      {it.file === null ? null : (
        <div className="qn-stack">
          <div className="qn-actions">
            <Button look={!saved && !sent ? "primary" : undefined} disabled={doing !== undefined || going === 0} onClick={() => void run("file", save)}>
              {doing === "file" ? "Filling in" : "Download the filled-in Excel file"}
            </Button>
            <small>Your customer’s own file with the answers in it. Nothing else in it changes.</small>
          </div>
          <div role="status">{saved ? <small>Downloaded. {open === undefined || open.length + blank === 0 ? "Every question has its answer in it." : "What it still needs is listed above."}</small> : null}</div>
        </div>
      )}
      {it.file === null ? (
        ways
      ) : (
        <details className="qn-more">
          <summary>Copy the answers, or get a CSV</summary>
          <div className="qn-stack">{ways}</div>
        </details>
      )}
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
