/** The sidebar row that opens Fact Stamp (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useLive } from "./shared/page";
import { useBusy } from "./api";
import { type Desk, tally } from "./rules";

export default function LaunchEntry() {
  const { value } = useLive<Desk>("fact-stamp", "show");
  const busy = useBusy();
  const at = value?.drafts.find((draft) => busy.has(draft.conversation) && (!draft.read || tally(draft).left > 0));
  const last = value?.drafts[0];
  const sum = last === undefined ? undefined : tally(last);
  const line =
    at !== undefined
      ? at.read
        ? `Checking ${at.claims.length - tally(at).left + 1} of ${at.claims.length}`
        : "Reading a draft"
      : sum === undefined || !last!.read
        ? "Send it a draft"
        : sum.disputed > 0
          ? `${sum.disputed} disputed`
          : sum.left > 0
            ? `${sum.left} not checked`
            : last!.claims.length === 0
              ? "Nothing to check"
              : `${sum.checked} of ${last!.claims.length} checked`;
  return <Launch name="Fact Stamp" line={line} />;
}
