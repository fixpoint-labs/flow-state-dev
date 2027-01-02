/** Every change made in Notion from here, in Notion Assistant's panel (`workstation.panelTabs`). */
import { useState } from "react";
import { Button, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import type { Change } from "./api";
import { InNotion, Panel } from "./panel";

const DID = { "notion-create-pages": "Created", "notion-update-page": "Changed", "notion-create-comment": "Commented on" } as const;
const OUTCOME = {
  done: undefined,
  refused: "Notion refused this. Nothing was changed.",
  unsure: "Notion didn't confirm this. Look at the page to see if it was made.",
} as const;
const STEP = 30;
const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function ChangesPanel() {
  return <Panel needsNotion={false}>{({ changes }) => (changes.length === 0 ? <p className="ntn-soft">No changes yet. Each change teammates make in Notion is listed here, asked about or not.</p> : <Changes changes={changes} />)}</Panel>;
}

function Changes({ changes }: { changes: readonly Change[] }) {
  const team = useTeam();
  const nameOf = (id: string) => team?.find((one) => one.id === id)?.name ?? id;
  const [most, setMost] = useState(STEP);
  return (
    <>
      <ul className="ntn-changes">
        {changes.slice(0, most).map((change) => (
          <li key={change.id} data-outcome={change.outcome}>
            <p>
              {DID[change.tool]} <b><InNotion url={change.url}>{change.title}</InNotion></b>
            </p>
            {change.lines.length === 0 ? null : <p className="ntn-soft">{change.lines.join(" · ")}</p>}
            {OUTCOME[change.outcome] === undefined ? null : <p className="ntn-outcome">{OUTCOME[change.outcome]}</p>}
            <p className="ntn-soft">
              {when(change.at)}
              {change.approved ? "" : ", without asking"}
              {change.by === null ? "" : `, ${nameOf(change.by)}`}
            </p>
          </li>
        ))}
      </ul>
      {changes.length > most ? (
        <Button look="quiet" onClick={() => setMost(most + STEP)}>
          Show {Math.min(STEP, changes.length - most)} more
        </Button>
      ) : null}
    </>
  );
}
