/** *Start thread* under a teammate's reply, or *Open thread* once that reply has one, open or closed. */
import type { ComponentType, ReactNode } from "react";
import { unsentItem, useOffered, useThreads } from "./api";

type Props = {
  workerId: string;
  sessionId: string;
  replyId: string;
  text: string;
  openSheet: (key: string, item?: string) => void;
  ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }>;
};

export default function ThreadButton({ workerId, sessionId, replyId, text, openSheet, ReplyButton }: Props) {
  const { threads } = useThreads();
  const offered = useOffered(workerId);
  if (threads === undefined || offered !== true) return null;
  const started = threads.some((thread) => thread.replyId === replyId);
  return (
    <ReplyButton onClick={() => openSheet("threads/thread", started ? replyId : unsentItem({ replyId, workerId, sessionId, text }))}>
      {started ? "Open thread" : "Start thread"}
    </ReplyButton>
  );
}
