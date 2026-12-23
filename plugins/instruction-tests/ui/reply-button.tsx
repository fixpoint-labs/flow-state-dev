/** "Save as test", under a teammate's reply (`teammates.replyButtons`). It opens the form filled in; nothing is saved until the user says so. */
import type { ComponentType, ReactNode } from "react";
import { replyItem, useKeptRecord, useTeam } from "./api";
import { mainScreenOpener, type MainScreenLinks } from "./shared/main-screen";

interface Props extends MainScreenLinks {
  readonly workerId: string;
  readonly sessionId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
export default function SaveAsTest({ workerId, sessionId, replyId, text, ReplyButton, ...links }: Props) {
  const { team } = useTeam();
  const { kept } = useKeptRecord();
  const open = mainScreenOpener(links, "instruction-tests");
  if (open === undefined || text.trim() === "" || kept === undefined || team?.some((one) => one.id === workerId) !== true) return null;
  return (
    <ReplyButton onClick={() => open(replyItem({ worker: workerId, session: sessionId, reply: replyId }))}>
      {kept.saved.some((one) => one.reply === replyId) ? "Open its test" : "Save as test"}
    </ReplyButton>
  );
}
