/** What happened on one issue or several, newest first (`data:linear:activity`). */
import type { WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Entry } from "./api";
import { Card, Timeline } from "./cards";

export default function ActivityCard({ item }: WorkstationCardProps<{ entries: readonly Entry[] }>) {
  const { entries } = item.value;
  const issues = [...new Set(entries.map((entry) => entry.issue).filter(Boolean))];
  return (
    <Card title={issues.length === 1 ? `What happened on ${issues[0]}` : "What happened"} count={entries.length}>
      {entries.length === 0 ? <p className="lin-soft">Nothing in this time.</p> : <Timeline entries={entries} most={8} issues={issues.length > 1} />}
    </Card>
  );
}
