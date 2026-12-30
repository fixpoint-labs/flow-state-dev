/** The button under a teammate's reply (`workstation.replyButtons`): it opens the board with that reply in hand. */
import type { ComponentType, ReactNode } from "react";
import { hold } from "./held-reply";

interface Props {
  readonly openPage: (key: string, item?: string) => void;
  readonly workerId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }>;
}

export default function WeighReply({ workerId, replyId, text, ReplyButton, openPage }: Props) {
  // Analyst's own replies are about the board already.
  if (workerId === "evidence-board.analyst") return null;
  const weigh = () => {
    hold({ replyId, workerId, text, picked: window.getSelection()?.toString().trim() ?? "" });
    openPage("evidence-board", replyId);
  };
  return <ReplyButton onClick={weigh}>Weigh the evidence</ReplyButton>;
}
