/** One issue, as a card in the conversation (`data:linear:issue`). */
import type { WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import type { IssueValue } from "./api";
import { Card, InLinear, Issue, Pin, Status, useAgain } from "./cards";

export default function IssueCard({ item }: WorkstationCardProps<IssueValue>) {
  const { now, button, problem, read } = useAgain(item.value, "issue", { id: item.value.id });
  return (
    <Card
      title={
        <>
          <span className="lin-id">
            <InLinear url={now.url}>{now.id}</InLinear>
          </span>{" "}
          {now.title}
        </>
      }
      tools={
        <>
          <Status status={now.status} type={now.type} />
          <Pin row={now} />
          {button}
        </>
      }
      foot={read}
    >
      {problem}
      <Issue issue={now} />
    </Card>
  );
}
