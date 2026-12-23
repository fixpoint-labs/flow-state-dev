/** The sidebar row that opens the plugin (`teammates.sectionItems`): what the last tested change came to. */
import { useKeptRecord } from "./api";
import { type Kept, stateOf } from "./rules";
import { Launch } from "./shared/parts";

function line(kept: Kept | undefined): string {
  if (kept === undefined) return "";
  const last = kept.runs[0];
  if (last !== undefined) {
    const state = stateOf(last, Date.now());
    if (state === "running") return `${last.landed} of ${last.wanted} answers`;
    if (state === "done" && last.outcome === null) return last.counts.worse > 0 ? `Last change: ${last.counts.worse} worse` : last.counts.better > 0 ? `Last change: ${last.counts.better} better` : "Last change: nothing worse";
  }
  return kept.saved.length === 0 ? "Try a change safely" : kept.saved.length === 1 ? "1 saved request" : `${kept.saved.length} saved requests`;
}

export default function LaunchEntry() {
  return <Launch name="Instruction Tests" line={line(useKeptRecord().kept)} />;
}
