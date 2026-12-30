import { viewRef } from "@flow-state-dev/client";
import { useAction, useView } from "@flow-state-dev/react";

const LIST = viewRef("poc-threads", "list");

export default function ThreadButton({ workerId, sessionId, replyId, text, openSheet, ReplyButton }: any) {
  const list = useView(LIST, {} as never, { pollIntervalMs: 2_000 });
  const start = useAction({ flowKind: "poc-threads", action: "start", result: true });
  if (list.value === undefined) return null;
  const started = (list.value as { threads: { replyId: string }[] }).threads.some((thread) => thread.replyId === replyId);
  const open = () => openSheet("poc-threads/thread", replyId);
  if (started) return <ReplyButton onClick={open}>Open thread</ReplyButton>;
  return (
    <ReplyButton
      onClick={async () => {
        await start.execute({ replyId, workerId, sessionId, text }, `poc-${crypto.randomUUID()}`);
        list.refresh();
        open();
      }}
    >
      Start thread
    </ReplyButton>
  );
}
