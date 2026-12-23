/** The sidebar row that opens the office (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useLive } from "./shared/page";
import type { Task, Waiting } from "./rules";

export default function LaunchEntry() {
  const { value } = useLive<{ tasks: Task[]; items: Waiting[] }>("workforce-roster", "inbox");
  const needs = value?.items.length ?? 0;
  const under = value?.tasks.filter((task) => task.status === "running").length ?? 0;
  const line = needs > 0 ? (needs === 1 ? "1 thing needs you" : `${needs} things need you`) : under > 0 ? (under === 1 ? "1 task under way" : `${under} tasks under way`) : "See your team at work";
  return <Launch name="The Office" line={line} />;
}
