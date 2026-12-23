/** What stands between the answers and a finished form: every cell that stays empty, and why. */
import { useAct } from "./api";
import { plural, useDoing } from "./bits";
import type { Shown } from "./form";
import type { Left } from "./fill-workbook";
import type { Questionnaire, Tally } from "./rules";
import { Button } from "./shared/parts";

export type Open = Pick<Left, "at" | "row" | "why"> & { readonly cell?: string };
const WHY: Record<Left["why"], (many: number) => string> = {
  choice: (many) => `${plural(many, "answer")} with no Yes or No, so that cell stays empty`,
  list: (many) => `${plural(many, "answer")} the form’s own drop-down doesn’t offer. Your words go in the column for comments`,
  formula: (many) => `${plural(many, "answer")} for a cell the form works out itself`,
  merged: (many) => `${plural(many, "answer")} for a cell that covers several questions`,
};

export function Settle({ it, count, left, others, refresh, onShow, onOpen }: { it: Questionnaire; count: Tally; left: readonly Open[]; others: readonly string[]; refresh: () => void; onShow: (which: Shown) => void; onOpen: (item: string) => void }) {
  const gaps = count.gaps + count.todo;
  const lines = (Object.keys(WHY) as Left["why"][]).map((why) => ({ why, open: left.filter((one) => one.why === why) })).filter((one) => one.open.length > 0);
  if (count.check + gaps + lines.length + it.removed.length + others.length === 0) return null;
  return (
    <div className="qn-stack qn-settle">
      {count.check + gaps + lines.length + it.removed.length === 0 ? null : <h4 className="qn-label">Before you send it</h4>}
      {count.check === 0 ? null : (
        <div className="qn-line">
          <span>{plural(count.check, "answer")} not approved yet, left blank</span>
          <Button onClick={() => onShow("check")}>Check {count.check === 1 ? "it" : "them"}</Button>
        </div>
      )}
      {gaps === 0 ? null : (
        <div className="qn-line">
          <span>{plural(gaps, "question")} with no answer</span>
          <Button onClick={() => onShow("gap")}>See {gaps === 1 ? "it" : "them"}</Button>
        </div>
      )}
      {lines.map(({ why, open }) => (
        <details key={why} className="qn-more">
          <summary>{WHY[why](open.length)}</summary>
          <ul className="qn-plain qn-open">
            {open.map((one) => {
              const item = it.items.find((other) => other.tab === one.at && other.row === one.row);
              return (
                <li key={`${one.at} ${one.row}`}>
                  <button type="button" className="qn-link" disabled={item === undefined} onClick={() => onOpen(item!.id)}>
                    {item?.question ?? "The heading over your answers"}
                  </button>
                  {one.cell === undefined ? null : <small>{it.tabs.length > 1 ? `${it.tabs[one.at]!.name}, ${one.cell}` : one.cell}</small>}
                </li>
              );
            })}
          </ul>
        </details>
      ))}
      {it.removed.length === 0 ? null : <TakenOff it={it} refresh={refresh} />}
      {others.length === 0 ? null : (
        <small>
          {others.length === 1 ? "One sheet stays as it came" : `${others.length} sheets stay as they came`}: {others.join(", ")}. If {others.length === 1 ? "it asks" : "one of them asks"} you for something, fill it in in Excel.
        </small>
      )}
    </div>
  );
}

/** The questions taken off the form, each a press from being back. */
export function TakenOff({ it, refresh }: { it: Questionnaire; refresh: () => void }) {
  const act = useAct();
  const { doing, run, said } = useDoing();
  return (
    <details className="qn-more">
      <summary>{plural(it.removed.length, "question")} you took off the form</summary>
      {said}
      <ul className="qn-plain qn-open">
        {it.removed.map((item) => (
          <li key={item.id}>
            <span>{item.question}</span>
            <Button disabled={doing !== undefined} aria-label={`Put back: ${item.question}`} onClick={() => void run("back", async () => (await act("putBack", { questionnaire: it.id, item: item.id }), refresh()))}>
              Put it back
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}
