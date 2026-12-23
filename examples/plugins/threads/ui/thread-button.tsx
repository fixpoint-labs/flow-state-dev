/** *Start thread* under a teammate's reply, or *Open thread* once that reply has one, open or closed. */
import type { ComponentType, ReactNode } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";
import { unsentItem, useThreads, WORKER_FLOW } from "./api";

type Props = {
  workerId: string;
  sessionId: string;
  replyId: string;
  text: string;
  openSheet: (key: string, item?: string) => void;
  ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }>;
};

const ROSTER = viewRef("workforce-roster", "roster");

export default function ThreadButton({ workerId, sessionId, replyId, text, openSheet, ReplyButton }: Props) {
  const { threads } = useThreads();
  const roster = useView(ROSTER, {} as never).value as readonly { id: string; flow: string }[] | undefined;
  if (threads === undefined || roster?.find((worker) => worker.id === workerId)?.flow !== WORKER_FLOW) return null;
  const started = threads.some((thread) => thread.replyId === replyId);
  return (
    <ReplyButton onClick={() => openSheet("threads/thread", started ? replyId : unsentItem({ replyId, workerId, sessionId, text }))}>
      {started ? "Open thread" : "Start thread"}
    </ReplyButton>
  );
}
