/** Under each reply (`workstation.replyButtons`): say that something about it wasn't right. */
import type { ComponentType, ReactNode } from "react";
import type { Links } from "./shared/page";

export default function ReplyButtonFill({ workerId, sessionId, replyId, openSheet, ReplyButton }: Links & { workerId: string; sessionId: string; replyId: string; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> }) {
  return <ReplyButton onClick={() => openSheet("task-monitor/report", JSON.stringify([workerId, sessionId, replyId]))}>Look into this</ReplyButton>;
}
