/** The sidebar row that opens Time Machine (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useOldest } from "./api";
import { MONTH, sameDay } from "./rules";
import { shortDate } from "./words";

export default function LaunchEntry() {
  const oldest = useOldest();
  const now = Date.now();
  const line = oldest === undefined ? "" : oldest === null ? "Nothing to rewind yet" : sameDay(oldest, now) ? "Rewind today" : `Rewind to ${shortDate(Math.max(oldest, now - MONTH))}`;
  return <Launch name="Time Machine" line={line} />;
}
