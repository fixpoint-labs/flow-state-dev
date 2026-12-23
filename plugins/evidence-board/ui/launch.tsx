/** The sidebar row that opens the board (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useLive } from "./shared/page";
import { type Board, NO_BOARD, standings } from "./rules";

export default function LaunchEntry() {
  const { value: board = NO_BOARD } = useLive<Board>("evidence-board", "show");
  const { ranked, leader, tied } = standings(board);
  const line = board.question === "" ? "Ask a messy question" : leader !== null ? `Leads: ${leader.text}` : tied ? "Too close to call" : ranked.length === 0 ? board.question : "Nothing holds up yet";
  return <Launch name="Evidence Board" line={line} />;
}
