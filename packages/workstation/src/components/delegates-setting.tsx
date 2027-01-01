// FIX-3583.
/**
 * *Can hand tasks to*, in *Hire a teammate* and *Edit teammate*: a tick for each other teammate you
 * talk to, off until the user ticks it. The coders have a list of their own, the `coder` plugin's
 * (`coder-settings.tsx`), and a worker only other teammates file for (`userSession: none`) isn't
 * offered: its lead's file names it.
 */
import type { ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { canHandTo, settingsWithTick } from "../lib/coder-ticks";
import { displayName, isTeammate } from "../lib/roster";
import type { WorkstationWorkerSettingsProps } from "./fill-props";

export function DelegatesSetting({ teammates, workerId, settings, saved, setSetting }: Omit<WorkstationWorkerSettingsProps, "mode"> & { teammates: readonly RosterEntry[] }): ReactNode {
  const others = teammates.filter((each) => each.id !== workerId && isTeammate(each));
  if (others.length === 0) return null;
  const tick = (id: string, on: boolean) => {
    const next = settingsWithTick(saved, settings, id, on);
    setSetting("delegates", next.delegates);
    setSetting("delegatesExcept", next.delegatesExcept);
  };
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-xs font-medium text-text-2">Can hand tasks to</legend>
      <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
        {others.map((other) => (
          <label key={other.id} className="flex items-center gap-2">
            <input type="checkbox" checked={canHandTo(settings, other.id)} onChange={(event) => tick(other.id, event.target.checked)} className="size-4 accent-brand" />
            {displayName(other)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
