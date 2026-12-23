/**
 * *Can hand coding to*, in *Hire a teammate* and *Edit teammate*: a tick for each coder on the roster,
 * one the user hired included. The `coder` plugin's fill of `workerSettings` (`kit.mts`), which the page
 * supplies as the host library `@flow-state-dev/teammates/coder` (`main.tsx`). With no coder on the
 * roster, as when coding is off, it draws nothing.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { canHandTo, settingsForCoders } from "../lib/coder-ticks";
import { displayName, takesTasks, useWorkforce } from "../lib/roster";
import type { TeammatesWorkerSettingsProps } from "./fill-props";

/** The ticks. A coder is a worker on the coding flow, never one id. */
export function CodersSetting({ settings, setSetting }: TeammatesWorkerSettingsProps): ReactNode {
  const workforce = useWorkforce();
  const [coders, setCoders] = useState<readonly RosterEntry[]>([]);
  useEffect(() => workforce.watchRoster((roster) => setCoders(roster.filter(takesTasks))), [workforce]);
  // The settings the form opened with: a tick put back as it was leaves nothing to save.
  const [start] = useState(settings);
  if (coders.length === 0) return null;
  const ids = coders.map((coder) => coder.id);
  const tick = (id: string, on: boolean) => {
    const next = settingsForCoders(start, ids, new Set(ids.filter((each) => (each === id ? on : canHandTo(settings, each)))));
    setSetting("delegates", next.delegates);
    setSetting("delegatesExcept", next.delegatesExcept);
  };
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-xs font-medium text-text-2">Can hand coding to</legend>
      {coders.map((coder) => (
        <label key={coder.id} className="flex items-center gap-2">
          <input type="checkbox" checked={canHandTo(settings, coder.id)} onChange={(event) => tick(coder.id, event.target.checked)} className="size-4 accent-brand" />
          {displayName(coder)}
        </label>
      ))}
    </fieldset>
  );
}
