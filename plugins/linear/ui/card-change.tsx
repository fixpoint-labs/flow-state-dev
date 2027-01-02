/** A change the user approved, as one line of the conversation (`data:linear:change`). */
import { Screen, type WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import { DID, OUTCOME, type Change } from "./api";
import { InLinear, StatusMark } from "./cards";

export default function ChangeCard({ item }: WorkstationCardProps<Change>) {
  const change = item.value;
  const problem = OUTCOME[change.outcome];
  return (
    <Screen accent="iris" className="lin-changed" data-outcome={change.outcome}>
      <p>
        {problem === undefined ? DID[change.tool] : change.outcome === "refused" ? "Refused:" : "Not confirmed:"} {change.issue === null ? null : <InLinear url={change.url}>{change.issue}</InLinear>} {change.title}
        {change.lines.length === 0 ? null : <span className="lin-soft"> · {change.lines.join(" · ")}</span>}
        {change.approved ? null : <span className="lin-soft"> · without asking</span>}
      </p>
      {problem === undefined ? <StatusMark type="completed" /> : <span className="lin-outcome">{problem}</span>}
    </Screen>
  );
}
