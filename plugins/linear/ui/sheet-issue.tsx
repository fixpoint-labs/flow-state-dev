/** One issue in full, in the sheet beside Linear Assistant's panel (`workstation.sheets`). */
import { Loading, type WorkstationSheetProps } from "@flow-state-dev/workstation/plugin-ui";
import type { IssueValue } from "./api";
import { Issue, Pin, Status } from "./cards";
import { Panel, useAsked } from "./panel";

export default function IssueSheet({ item }: WorkstationSheetProps) {
  return item === undefined ? null : <Panel>{({ changes }) => <Opened id={item} when={changes.map((one) => one.id + one.outcome).join()} />}</Panel>;
}

function Opened({ id, when }: { id: string; when: string }) {
  const { value: issue, waiting, problem, read, button } = useAsked<IssueValue>("issue", { id }, when);
  return (
    <>
      {problem}
      {waiting ? <Loading label={`Reading ${id}`} /> : null}
      {issue === undefined ? null : (
        <>
          <header>
            <h3>
              <span className="lin-id">{issue.id}</span> {issue.title}
            </h3>
            <span className="lin-tools">
              <Status status={issue.status} type={issue.type} />
            </span>
          </header>
          <Issue issue={issue} link />
        </>
      )}
      <footer>
        {read}
        {button}
      </footer>
    </>
  );
}
