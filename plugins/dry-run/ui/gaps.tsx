/** What the plan lacks, one entry each, and what was done about the rest. */
import { Button } from "./shared/parts";
import type { Held } from "./api";
import { Copy } from "./copy";
import { type Gap, headline, openGaps, placeOf, type Plan, request } from "./rules";

export function Gaps({ held }: { held: Held }) {
  const { plan } = held;
  const dealt = plan.gaps.filter((gap) => gap.state !== "open");
  return (
    <>
      {openGaps(plan).length === 0 ? null : (
        <ul className="dr-open">
          {openGaps(plan).map((gap) => (
            <Open key={gap.id} held={held} gap={gap} />
          ))}
        </ul>
      )}
      {dealt.length === 0 ? null : (
        <ul className="dr-dealt" aria-label="Sorted out">
          {dealt.map((gap) => (
            <li key={gap.id}>
              <span>
                <b>{WORD[gap.state]}</b> {gap.state === "planned" ? done(plan, gap) : `${gap.who}: ${gap.what}`}
              </span>
              <Button look="quiet" onClick={() => held.settle(gap.id, "open")} aria-label={`Undo: ${headline(gap)}`}>
                Undo
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
const WORD = { open: "", planned: "In the plan.", settled: "Settled.", dismissed: "Not needed." } as const;
function done(plan: Plan, gap: Gap): string {
  const number = plan.steps.findIndex((step) => step.id === gap.fix?.step) + 1;
  return `Step ${number}, ${headline(gap).replace(/ needs? to /, " to ")}`;
}

function Open({ held, gap }: { held: Held; gap: Gap }) {
  const { plan } = held;
  const number = plan.steps.findIndex((step) => step.id === gap.step) + 1;
  // Its step went with an edit of the plan.
  if (number === 0) return null;
  const fix = placeOf(plan, gap);
  const from = plan.steps.findIndex((step) => step.id === fix.step.id) + 1;
  return (
    <li data-kind={gap.kind}>
      <p className="dr-kind">
        {gap.kind === "stops" ? "Stops" : "Confirm before"} step {number}
      </p>
      <h4>{headline(gap)}</h4>
      <p>{gap.why}</p>
      <div className="dr-acts">
        <Button onClick={() => held.settle(gap.id, "planned")}>{fix.kind === "add" ? `Add as step ${fix.number}` : `Move step ${from} to ${fix.number}`}</Button>
        <Copy text={request(plan, gap)} label="Copy a request" />
        <Button look="quiet" onClick={() => held.settle(gap.id, "settled")}>
          Already settled
        </Button>
        <Button look="quiet" onClick={() => held.settle(gap.id, "dismissed")}>
          Not needed
        </Button>
      </div>
    </li>
  );
}
