/** The button under a teammate's reply (`teammates.replyButtons`): it opens the board with that reply in hand. */
import type { ComponentType, ReactNode } from "react";
import { hold } from "./held-reply";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";

interface Props extends MainScreenLinks {
  readonly workerId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }>;
}

export default function WeighReply({ workerId, replyId, text, ReplyButton, ...links }: Props) {
  const open = mainScreenOpener(links, "evidence-board");
  // Analyst's own replies are about the board already.
  if (workerId === "teammates.evidence-board-analyst" || open === undefined) return null;
  const weigh = () => {
    hold({ replyId, workerId, text, picked: window.getSelection()?.toString().trim() ?? "" });
    open(replyId);
  };
  return <ReplyButton onClick={weigh}>Weigh the evidence</ReplyButton>;
}
