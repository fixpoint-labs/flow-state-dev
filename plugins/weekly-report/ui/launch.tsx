/** The sidebar entry that opens the report (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useShelf } from "./api";
import { weekOf } from "./rules";
import { standing } from "./words";

export default function LaunchEntry() {
  const { value } = useShelf();
  const now = Date.now();
  return <Launch name="Weekly Report" line={value === undefined ? " " : standing(value.reports, weekOf(now), now)} />;
}
