/** The `fixed-label` control's button: starts and opens as the real one does, and always reads the same. */
import { useNotes, useStartNote, type ReplyButtonProps } from "./api";

export default function FixedLabelButton({ openSheet, ReplyButton, ...reply }: ReplyButtonProps) {
  const { refresh } = useNotes();
  const { start } = useStartNote();
  const begin = async () => {
    await start(reply);
    refresh();
    openSheet("reply-notes/note", reply.replyId);
  };
  return <ReplyButton onClick={() => void begin()}>Start note</ReplyButton>;
}
