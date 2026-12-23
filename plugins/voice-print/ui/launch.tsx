/** The sidebar row that opens Voice Print (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { inUse } from "./rules";
import { type Shown, useActs, useArrivals, useShown } from "./api";

function line({ drafts, voice }: Shown): string {
  const ready = drafts.filter((draft) => draft.state === "ready").length;
  if (ready > 0) return ready === 1 ? "1 draft to edit" : `${ready} drafts to edit`;
  if (drafts.some((draft) => draft.state === "writing" && draft.problem === null)) return "A draft is coming";
  const using = inUse(voice.rules).length;
  if (using < voice.rules.length) return `${voice.rules.length - using} new ${voice.rules.length - using === 1 ? "rule" : "rules"} to look at`;
  if (using > 0) return using === 1 ? "1 rule in use" : `${using} rules in use`;
  return "Your style guide";
}

export default function LaunchEntry() {
  const { value, refresh } = useShown();
  const { act } = useActs(refresh);
  // The sheet may be closed when a draft is ready.
  useArrivals(value?.drafts, act);
  return <Launch name="Voice Print" line={value === undefined ? "" : line(value)} />;
}
