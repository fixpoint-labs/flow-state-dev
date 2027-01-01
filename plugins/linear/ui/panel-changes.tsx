/** Every change made in Linear from here, in Linear Assistant's panel (`workstation.panelTabs`). */
import { useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { DID, OUTCOME, type Change } from "./api";
import { Few, InLinear } from "./cards";
import { Panel } from "./panel";

const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function ChangesPanel() {
  return <Panel needsKey={false}>{({ changes }) => (changes.length === 0 ? <p className="lin-soft">No changes yet. Each change teammates make in Linear is listed here, asked about or not.</p> : <Changes changes={changes} />)}</Panel>;
}

function Changes({ changes }: { changes: readonly Change[] }) {
  const team = useTeam();
  const nameOf = (id: string) => team?.find((one) => one.id === id)?.name ?? id;
  return (
    <Few items={changes} most={30}>
      {(change) => (
        <li key={change.id} className="lin-item" data-outcome={change.outcome}>
          <p>
            {DID[change.tool]} {change.issue === null ? null : <InLinear url={change.url}>{change.issue}</InLinear>} <b>{change.title}</b>
          </p>
          {change.lines.length === 0 ? null : <p className="lin-soft">{change.lines.join(" · ")}</p>}
          {OUTCOME[change.outcome] === undefined ? null : <p className="lin-outcome">{OUTCOME[change.outcome]}</p>}
          <p className="lin-soft lin-meta">
            {when(change.at)}
            {change.approved ? "" : ", without asking"}
            {change.by === null ? "" : `, ${nameOf(change.by)}`}
          </p>
        </li>
      )}
    </Few>
  );
}
