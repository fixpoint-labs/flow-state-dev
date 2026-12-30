/** What stands between the answers and a finished form: every cell that stays empty, and why. */
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useAct } from "./api";
import { Choices, plural, useDoing } from "./bits";
import type { Shown } from "./form";
import type { Left, Other } from "./fill-workbook";
import type { Questionnaire, Tally } from "./rules";

/** `bare`: a Yes or No and nothing beside it, which is fine where the form asks for no more. */
type Why = Left["why"] | "bare";
export type Open = Pick<Left, "at" | "row"> & { readonly why: Why; readonly cell?: string };
const WHY: Record<Why, (many: number) => string> = {
  choice: (many) => `${plural(many, "answer")} with no Yes or No, so that cell stays empty`,
  list: (many) => `${plural(many, "answer")} the form’s own drop-down doesn’t offer. Your words go in the column for comments`,
  formula: (many) => `${plural(many, "answer")} for a cell the form works out itself`,
  merged: (many) => `${plural(many, "answer")} for a cell that covers several questions`,
  bare: (many) => `${plural(many, "answer")} with only a Yes, No or N/A, and the comment beside it empty`,
};

/** Once sent, the record of what went out like this. */
export function Settle({ it, count, left, others, refresh, onShow, onOpen }: { it: Questionnaire; count: Tally; left: readonly Open[]; others: readonly Other[]; refresh: () => void; onShow: (which: Shown) => void; onOpen: (item: string) => void }) {
  const act = useAct();
  const { doing, run, said } = useDoing();
  const sent = it.sentAt !== null;
  const gaps = count.gaps + count.todo;
  const asks = others.filter((one) => one.questions > 0);
  const quiet = others.filter((one) => one.questions === 0);
  const lines = (Object.keys(WHY) as Why[]).map((why) => ({ why, open: left.filter((one) => one.why === why) })).filter((one) => one.open.length > 0);
  if (count.check + gaps + lines.length + it.removed.length + others.length === 0) return null;
  return (
    <div className="qn-stack qn-settle">
      {count.check + gaps + lines.length + it.removed.length + asks.length === 0 ? null : <h4 className="qn-label">{sent ? "It went out with" : "Before you send it"}</h4>}
      {said}
      {count.check === 0 ? null : (
        <div className="qn-line">
          <span>{plural(count.check, "answer")} not approved yet, left blank</span>
          <Button onClick={() => onShow("check")}>Check {count.check === 1 ? "it" : "them"}</Button>
        </div>
      )}
      {gaps === 0 ? null : (
        <div className="qn-line">
          <span>{plural(gaps, "question")} {sent ? "left blank" : "with no answer"}</span>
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
                  {why !== "choice" || sent || item === undefined ? null : <Choices value={null} disabled={doing !== undefined} onChange={(choice) => void run("choose", async () => (await act("choose", { questionnaire: it.id, item: item.id, choice }), refresh()))} />}
                  {one.cell === undefined ? null : <small>{it.tabs.length > 1 ? `${it.tabs[one.at]!.name}, ${one.cell}` : one.cell}</small>}
                </li>
              );
            })}
          </ul>
        </details>
      ))}
      {asks.map((one) => (
        <p key={one.name} className="qn-line">
          <span>
            The sheet “{one.name}” has {plural(one.questions, "place")} for an answer, and you left it out
          </span>
        </p>
      ))}
      {it.removed.length === 0 ? null : <TakenOff it={it} refresh={refresh} />}
      {quiet.length === 0 ? null : (
        <small>
          No place for answers was found on {quiet.length === 1 ? "one other sheet" : `${quiet.length} other sheets`}: {quiet.map((one) => one.name).join(", ")}.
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
            {it.sentAt !== null ? null : <Button disabled={doing !== undefined} aria-label={`Put back: ${item.question}`} onClick={() => void run("back", async () => (await act("putBack", { questionnaire: it.id, item: item.id }), refresh()))}>
              Put it back
            </Button>}
          </li>
        ))}
      </ul>
    </details>
  );
}
