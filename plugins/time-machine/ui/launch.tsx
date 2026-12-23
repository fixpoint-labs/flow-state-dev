/** The sidebar row that opens Time Machine (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useEndedSince } from "./api";
import { startOfDay } from "./rules";

export default function LaunchEntry() {
  const ended = useEndedSince(startOfDay(startOfDay(Date.now()) - 1));
  const line = ended === undefined ? "" : ended.failed > 0 ? `${ended.failed} failed since yesterday` : ended.done > 0 ? `${ended.done} finished since yesterday` : "What changed, and when";
  return <Launch name="Time Machine" line={line} />;
}
