/** The sidebar row that opens the board (`teammates.sectionItems`). */
import { useLive } from "./shared/page";
import { Launch } from "./shared/parts";
import { type Board, EMPTY, overtaken } from "./rules";

export default function LaunchEntry() {
  const { value: { questions } = EMPTY } = useLive<Board>("evidence-board", "show");
  const open = questions.filter((question) => question.decision === null).length;
  const again = questions.filter((question) => overtaken(question) !== "").length;
  const line = again > 0 ? `${again} ${again === 1 ? "decision" : "decisions"} to look at again` : open > 0 ? `${open} open ${open === 1 ? "question" : "questions"}` : questions.length > 0 ? "Everything is decided" : "Weigh a decision";
  return <Launch name="Evidence Board" line={line} />;
}
