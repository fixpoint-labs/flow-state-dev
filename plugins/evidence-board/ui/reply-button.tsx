/** The button under a teammate's reply (`teammates.replyButtons`): it opens the board with that reply in hand. */
import type { ComponentType, ReactNode } from "react";
import { hold } from "./held-reply";

interface Props {
  readonly workerId: string;
  readonly replyId: string;
  readonly text: string;
  readonly openSheet: (key: string, item?: string) => void;
  readonly ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }>;
}

export default function WeighReply({ workerId, replyId, text, openSheet, ReplyButton }: Props) {
  // Analyst's own replies are about the board already.
  if (workerId === "teammates.evidence-board-analyst") return null;
  const weigh = () => {
    hold({ replyId, workerId, text, picked: window.getSelection()?.toString().trim() ?? "" });
    openSheet("evidence-board/board", replyId);
  };
  return <ReplyButton onClick={weigh}>Weigh the evidence</ReplyButton>;
}
