/** Copy the answers back beside the questions, or download the form filled in. Only approved answers go. */
import { useState } from "react";
import { useAct, useOriginal } from "./api";
import { copyText, download, plural, useDoing } from "./bits";
import type { Questionnaire, Standing, Tally } from "./rules";
import { Button } from "./shared/parts";
import { columnsOf, fillRows, joined, outOf, toCsv } from "./table";

export function GiveBack({ it, count, standings, refresh }: { it: Questionnaire; count: Tally; standings: ReadonlyMap<string, Standing>; refresh: () => void }) {
  const act = useAct();
  const original = useOriginal();
  const { doing, run, said } = useDoing();
  const [copied, setCopied] = useState<string>();
  const sent = it.sentAt !== null;
  const items = sent ? it.items.map((item) => ({ ...item, choice: item.sent?.choice ?? null, answer: item.sent?.answer ?? "" })) : it.items;
  const going = items.filter((item) => (sent ? item.answer !== "" || item.choice !== null : standings.get(item.id) === "ready")).length;
  const outFor = (tab: number) => outOf(items.filter((item) => item.tab === tab), (item) => sent || standings.get(item.id) === "ready");
  const left = count.total - going;
  return (
    <section className="qn-card qn-stack" aria-labelledby="qn-give">
      <h3 id="qn-give">{sent ? "What was sent" : left === 0 ? `All ${count.total} answers are approved` : `${going} of ${count.total} answers are approved`}</h3>
      {left === 0 ? null : <p className="qn-quiet">{sent ? `${plural(left, "question")} went out blank.` : `The other ${left} ${left === 1 ? "is" : "are"} left blank. Nothing goes out that you haven’t approved.`}</p>}
      {said}
      {it.tabs.map((tab, at) => {
        const out = outFor(at);
        if (out.length === 0) return null;
        const first = it.items.find((item) => item.tab === at)!.question;
        const beside = tab.columns.choice !== null && tab.columns.answer === tab.columns.choice + 1;
        const copy = (what: string, cells: (one: (typeof out)[number]) => readonly string[]) => (
          <Button
            key={what}
            look={copied === undefined && !sent ? "primary" : undefined}
            disabled={going === 0}
            onClick={() =>
              void run("copy", async () => {
                await copyText(columnsOf(out, cells));
                setCopied(`${at} ${what}`);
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
                ? copy("answers", (one) => [joined(one)])
                : beside
                  ? copy("both columns", (one) => [one.choice ?? "", one.answer])
                  : [copy("the Yes/No column", (one) => [one.choice ?? ""]), copy("the answers column", (one) => [one.answer])]}
              <Button disabled={doing !== undefined || going === 0} onClick={() => void run("csv", async () => {
                    download(it.tabs.length > 1 ? `${it.name} ${tab.name}` : it.name, toCsv(fillRows((await original(it.id)).tabs[at] ?? [], tab.columns, out)));
                    setCopied(`${at}`);
                  })}>
                Download CSV
              </Button>
            </div>
            <small role="status">{copied?.startsWith(`${at} `) ? `Copied, a row for each row of the form. Click the cell beside “${first.length > 70 ? `${first.slice(0, 69)}…` : first}” and paste.` : ""}</small>
          </div>
        );
      })}
      {sent ? null : (
        <div className="qn-actions qn-send">
          <Button look={copied === undefined ? undefined : "primary"} disabled={doing !== undefined || going === 0} onClick={() => void run("send", async () => (await act("send", { questionnaire: it.id }), refresh()))}>
            Mark as sent
          </Button>
          <small>Keeps what you sent as it is, and tells you if a library answer in it changes later.</small>
        </div>
      )}
    </section>
  );
}
