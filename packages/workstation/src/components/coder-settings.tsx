/**
 * *Can hand coding to* and *Preferred coder*, in *Hire a teammate* and *Edit teammate*: a tick for each
 * coder on the roster, one the user hired included, and which of the ticked ones a coding task goes to
 * when the user names none. The `coder` plugin's fill of `workerSettings` (`kit.mts`), which the page
 * supplies as the host library `@flow-state-dev/workstation/coder` (`main.tsx`). With no coder on the
 * roster, as when coding is off, it draws nothing. Nor does it for a teammate whose flow takes no
 * preferred coder, as Plugin Manager's: its turns are told of no coders, and its flow refuses the save.
 */
import type { ReactNode } from "react";
import { useView } from "@flow-state-dev/react";
import { rosterView } from "@flow-state-dev/workforce/browser";
import { useAppClient } from "../app/provider";
import { coderLabel } from "../lib/coders";
import { canHandTo, settingsForCoders } from "../lib/coder-ticks";
import { takesSetting, takesTasks } from "../lib/roster";
import type { WorkstationWorkerSettingsProps } from "./fill-props";
import { Field, field } from "./TeammateForms";

/** The ticks and the choice. A coder is a worker on the coding flow, never one id. */
export function CodersSetting({ workerId, settings, setSetting }: WorkstationWorkerSettingsProps): ReactNode {
  const { client, pollIntervalMs } = useAppClient();
  const roster = useView(rosterView, {}, { client, pollIntervalMs }).value ?? [];
  const coders = roster.filter(takesTasks);
  // Unset while hiring: a hire runs on the team's own flow, which takes it.
  const worker = roster.find((each) => each.id === workerId);
  // What is saved now, which a save just made can still be on its way to: a choice put back to it leaves nothing to save.
  const start: WorkstationWorkerSettingsProps["settings"] = worker?.settings ?? {};
  if (coders.length === 0 || (worker !== undefined && !takesSetting(worker, "preferredCoder"))) return null;
  const ids = coders.map((coder) => coder.id);
  const tick = (id: string, on: boolean) => {
    const next = settingsForCoders(start, ids, new Set(ids.filter((each) => (each === id ? on : canHandTo(settings, each)))));
    setSetting("delegates", next.delegates);
    setSetting("delegatesExcept", next.delegatesExcept);
  };
  const ticked = coders.filter((coder) => canHandTo(settings, coder.id));
  // A preference for a coder no longer ticked counts for nothing, so it reads as none.
  const preferred = ticked.find((coder) => coder.id === settings.preferredCoder)?.id ?? "";
  const prefer = (id: string) => setSetting("preferredCoder", id === (start.preferredCoder ?? "") ? undefined : id === "" ? null : id);
  return (
    <>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-xs font-medium text-text-2">Can hand coding to</legend>
        {coders.map((coder) => (
          <label key={coder.id} className="flex items-center gap-2">
            <input type="checkbox" checked={canHandTo(settings, coder.id)} onChange={(event) => tick(coder.id, event.target.checked)} className="size-4 accent-brand" />
            {coderLabel(coder)}
          </label>
        ))}
      </fieldset>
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
