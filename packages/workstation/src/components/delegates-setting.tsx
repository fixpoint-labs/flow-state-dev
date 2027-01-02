// FIX-3583.
/**
 * *Can hand tasks to*, in *Hire a teammate* and *Edit teammate*: a tick for each other teammate you
 * talk to, off until the user ticks it. The coders have a list of their own, the `coder` plugin's
 * (`coder-settings.tsx`), drawn with the same ticks. A worker only other teammates file for
 * (`userSession: none`) isn't offered: its lead's file names it.
 */
import type { ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { canHandTo, settingsWithTick } from "../lib/delegate-ticks";
import { displayName } from "../lib/roster";
import type { WorkstationWorkerSettingsProps } from "./fill-props";

type Settings = Pick<WorkstationWorkerSettingsProps, "settings" | "saved" | "setSetting">;

/** A tick for each of `workers` the teammate can hand work to. It stages both settings a tick may change. */
export function DelegateTicks({ legend, workers, labelOf, settings, saved, setSetting }: Settings & { legend: string; workers: readonly RosterEntry[]; labelOf: (worker: RosterEntry) => string }): ReactNode {
  const tick = (id: string, on: boolean) => {
    const next = settingsWithTick(saved, settings, id, on);
    setSetting("delegates", next.delegates);
    setSetting("delegatesExcept", next.delegatesExcept);
  };
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-xs font-medium text-text-2">{legend}</legend>
      <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
        {workers.map((worker) => (
          <label key={worker.id} className="flex items-center gap-2">
            <input type="checkbox" checked={canHandTo(settings, worker.id)} onChange={(event) => tick(worker.id, event.target.checked)} className="size-4 accent-brand" />
            {labelOf(worker)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The ticks for the other `teammates`, or nothing when there is no other. */
export function DelegatesSetting({ teammates, workerId, ...settings }: Settings & { teammates: readonly RosterEntry[]; workerId?: string }): ReactNode {
  const others = teammates.filter((each) => each.id !== workerId);
  return others.length === 0 ? null : <DelegateTicks legend="Can hand tasks to" workers={others} labelOf={displayName} {...settings} />;
}
