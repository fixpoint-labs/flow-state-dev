/** The sidebar row that opens the plugin (`teammates.sectionItems`): what the last tested change came to. */
import { useClock, useKeptRecord } from "./api";
import { type Kept, stateOf } from "./rules";
import { Launch } from "./shared/parts";

function line(kept: Kept | undefined, now: number): string {
  if (kept === undefined) return "";
  const last = kept.runs[0];
  if (last !== undefined) {
    const state = stateOf(last, now);
    if (state === "running") return `${last.landed} of ${last.wanted} answers`;
    if (state === "done" && last.outcome === null) {
      if (last.silent === true) return "Last change: no answers";
      const { worse, better, unsure, close } = last.counts;
      return `Last change: ${worse > 0 ? `${worse} worse` : unsure > 0 ? `${unsure} unclear` : close > 0 ? `${close} too close` : better > 0 ? `${better} better` : "nothing worse"}`;
    }
  }
  return kept.saved.length === 0 ? "Try a change safely" : kept.saved.length === 1 ? "1 saved request" : `${kept.saved.length} saved requests`;
}

export default function LaunchEntry() {
  const { kept } = useKeptRecord();
  return <Launch name="Instruction Tests" line={line(kept, useClock(true))} />;
}
