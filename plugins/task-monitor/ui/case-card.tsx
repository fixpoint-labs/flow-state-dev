/** What the analyst wrote down, as a card in its conversation (`data:task-monitor:case`). The sheet has the rest. */
import { Button, Loading, Screen, type WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import { useNames, useShown } from "./api";
import { CAUSES } from "./rules";
import "./task-monitor.css";

export default function CaseCard({ item, openSheet }: WorkstationCardProps<{ id: string }>) {
  const { value: state, answered, failed } = useShown();
  const names = useNames();
  const one = state?.cases.find((each) => each.id === item.value.id);
  if (state === undefined) return null;
  // The list can be from before this was written, so only a fresh one says that it's gone.
  if (one === undefined && (!answered || failed !== undefined)) return answered ? null : <Loading />;
  if (one === undefined) return <p className="tkm-quiet">What was found out here was deleted.</p>;
  if (one.finding === null) return <p className="tkm-quiet">{one.state === "looking" ? "Still looking into this." : "This look didn’t finish."}</p>;
  const { finding } = one;
  return (
    <Screen accent="coral" className="tkm-root tkm-card">
      <span className="tkm-quiet">
        {CAUSES[finding.cause]} · {names(one.worker)}
        {one.settled ? " · dealt with" : ""}
      </span>
      <strong>{finding.summary}</strong>
      {finding.change === "" && finding.rule === "" ? null : <p>{finding.change === "" ? `A rule for ${names(one.worker)}: ${finding.rule}` : finding.change}</p>}
      <Button look="primary" onClick={() => openSheet("task-monitor/case", one.id)}>
        See why, and what to do
      </Button>
    </Screen>
  );
}
