/**
 * How an installed plugin stands against the version Workstation's own `plugins/` folder has: one
 * line for its row, the button that takes that version, and whether *Update all* takes it too.
 */
import { cn } from "../lib/utils";
import type { Listed } from "./PluginsScreen";
import { plain } from "./TeammateForms";

/** A plugin's line: what this start did, or the version on offer and why it isn't in. `undefined` with nothing to say. */
export function updateWords({ standing, source, version: has }: Listed): string | undefined {
  if (standing === undefined) return undefined;
  const { update, failure, updatedFrom } = standing;
  if (update === undefined) return updatedFrom !== undefined ? `Updated from ${updatedFrom} on this start.` : standing.changed ? "Changed here." : undefined;
  const { version, why, asks = [], problem } = update;
  if (problem !== undefined) return `${version} can't be installed here: ${problem}`;
  if (failure !== undefined) return `${version} wasn't installed: ${failure}`;
  if (why === "asks") return `${version} needs your OK. It asks for ${asks.map((ask) => ask.replace(/\.$/, "")).join("; ")}.`;
  if (why === "changed") return `Changed here, so not updated. ${version} replaces your changes.`;
  if (why === "paused") return `${version} is available. Automatic updates are off.`;
  if (why === "off") return `${version} is available. A plugin that is off isn't updated by itself.`;
  if (why === "undone") return `The restart that updated it to ${version} failed, so it came back off.`;
  if (why === "file") return `From ${source ?? "a file"}, ${has} · the folder has ${version}.`;
  if (why === "checkout") return `Installed from another checkout. This one has ${version}.`;
  return `${version} goes in when Workstation next starts.`;
}

/** Whether *Update all* takes it: every version on offer that can be installed, except a lower one over a copy from a file. */
export const inUpdateAll = ({ standing }: Listed): boolean => standing?.update !== undefined && standing.update.problem === undefined && !standing.update.older;

/** The button that takes the folder's version. Nothing with none to take. */
export function UpdateButton({ listed, disabled, onUpdate }: { listed: Listed; disabled: boolean; onUpdate: () => void }) {
  const update = listed.standing?.update;
  if (update === undefined || update.problem !== undefined) return null;
  const { why, version } = update;
  const label = why === "file" || why === "checkout" ? `Switch to ${version}` : why === "asks" ? "Review" : why === "changed" ? "Replace" : why === "undone" ? "Turn on again" : why === "off" ? "Update and turn on" : "Update";
  return (
    <button type="button" className={cn(plain, "shrink-0 bg-card text-xs")} disabled={disabled} onClick={onUpdate}>
      {label}
    </button>
  );
}
