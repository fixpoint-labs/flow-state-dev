/**
 * *Can hand coding to* and *Preferred coder*, in *Hire a teammate* and *Edit teammate*: a tick for each
 * coder on the roster, one the user hired included, and which of the ticked ones a coding task goes to
 * when the user names none. The `coder` plugin's fill of `workerSettings` (`kit.mts`), which the page
 * supplies as the host library `@flow-state-dev/workstation/coder` (`main.tsx`). With no coder on the
 * roster, as when coding is off, it draws nothing. Nor does it for a teammate whose flow takes no
 * preferred coder, as Plugin Manager's: its turns are told of no coders, and its flow refuses the save.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { coderLabel } from "../lib/coders";
import { canHandTo } from "../lib/delegate-ticks";
import { onTeamFlow, takesTasks, useWorkforce } from "../lib/roster";
import { DelegateTicks } from "./delegates-setting";
import type { WorkstationWorkerSettingsProps } from "./fill-props";
import { Field, field } from "./TeammateForms";

/** The ticks and the choice. A coder is a worker on the coding flow, never one id. */
export function CodersSetting({ workerId, settings, saved, setSetting }: WorkstationWorkerSettingsProps): ReactNode {
  const workforce = useWorkforce();
  const [roster, setRoster] = useState<readonly RosterEntry[]>([]);
  useEffect(() => workforce.watchRoster(setRoster), [workforce]);
  const coders = roster.filter(takesTasks);
  // Unset while hiring: a hire runs on the team's own flow, which takes it.
  const worker = roster.find((each) => each.id === workerId);
  if (coders.length === 0 || (worker !== undefined && !onTeamFlow(worker))) return null;
  const ticked = coders.filter((coder) => canHandTo(settings, coder.id));
  // A preference for a coder no longer ticked counts for nothing, so it reads as none.
  const preferred = ticked.find((coder) => coder.id === settings.preferredCoder)?.id ?? "";
  const prefer = (id: string) => setSetting("preferredCoder", id === (saved.preferredCoder ?? "") ? undefined : id === "" ? null : id);
  return (
    <>
      <DelegateTicks legend="Can hand coding to" workers={coders} labelOf={coderLabel} settings={settings} saved={saved} setSetting={setSetting} />
      {ticked.length === 0 ? null : (
        <Field label="Preferred coder" hint="Where a coding task goes when you name no coder.">
          <select aria-label="Preferred coder" value={preferred} onChange={(event) => prefer(event.target.value)} className={field}>
            <option value="">None: it asks when several are ready</option>
            {ticked.map((coder) => (
              <option key={coder.id} value={coder.id}>
                {coderLabel(coder)}
              </option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}
