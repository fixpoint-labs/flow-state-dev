/** The sidebar row that opens your work, and says how much of it needs you (`teammates.sectionItems`). */
import { useBoard, useNow } from "./api";
import { newestResult } from "./jobs";
import { useKeptTime } from "./kept";
import { Launch } from "./shared/parts";

const count = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${n} ${more}`);
export default function LaunchEntry() {
  const { value } = useBoard(4_000);
  const [looked] = useKeptTime("my-work.looked");
  const now = useNow(60_000);
  const needs = value?.items.reduce((sum, { holds }) => sum + holds.length, 0) ?? 0;
  const under = value?.tasks.filter((task) => task.status === "running").length ?? 0;
  const ready = value !== undefined && newestResult(value.tasks, now) > looked;
  return <Launch name="My Work" line={needs > 0 ? count(needs, "thing needs you", "things need you") : ready ? "New results for you" : under > 0 ? count(under, "task under way", "tasks under way") : "Nothing needs you"} />;
}
