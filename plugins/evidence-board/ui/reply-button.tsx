/** The button under a teammate's reply (`workstation.replyButtons`): it opens the board with that reply in hand. */
import type { WorkstationReplyButtonProps } from "@flow-state-dev/workstation/plugin-ui";
import { hold } from "./held-reply";

export default function WeighReply({ workerId, replyId, text, ReplyButton, openPage }: WorkstationReplyButtonProps) {
  // Analyst's own replies are about the board already.
  if (workerId === "evidence-board.analyst") return null;
  const weigh = () => {
    hold({ replyId, workerId, text, picked: window.getSelection()?.toString().trim() ?? "" });
    openPage("evidence-board", replyId);
  };
  return <ReplyButton onClick={weigh}>Weigh the evidence</ReplyButton>;
}
