/** The sidebar row that opens the spec (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useShown } from "./api";
import { judge, tally } from "./rules";
import { lines } from "./words";

export default function LaunchEntry() {
  const { value } = useShown(5_000);
  const { all, proven, yours, broken } = tally(value === undefined ? new Map() : judge(value.spec, value.seen));
  const line = all === 0 ? "Lines that prove themselves" : broken > 0 ? `${lines(broken)} broken` : proven === all ? `All ${all} proven` : `${proven} of ${all} proven${yours > 0 ? `, ${yours} yours` : ""}`;
  return <Launch name="Living Spec" line={line} />;
}
