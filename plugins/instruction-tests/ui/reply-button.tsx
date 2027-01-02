/** "Save as test", under a teammate's reply (`workstation.replyButtons`). It opens the form filled in; nothing is saved until the user says so. */
import type { ComponentType, ReactNode } from "react";
import { replyItem, useKeptRecord, useTeam } from "./api";

interface Props {
  readonly workerId: string;
  readonly sessionId: string;
  readonly replyId: string;
  readonly text: string;
  readonly openPage: (key: string, item?: string) => void;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
export default function SaveAsTest({ workerId, sessionId, replyId, text, openPage, ReplyButton }: Props) {
  const { team } = useTeam();
  const { kept } = useKeptRecord();
  if (text.trim() === "" || kept === undefined || team?.some((one) => one.id === workerId) !== true) return null;
  return (
    <ReplyButton onClick={() => openPage("instruction-tests", replyItem({ worker: workerId, session: sessionId, reply: replyId }))}>
      {kept.saved.some((one) => one.reply === replyId) ? "Open its test" : "Save as test"}
    </ReplyButton>
  );
}
