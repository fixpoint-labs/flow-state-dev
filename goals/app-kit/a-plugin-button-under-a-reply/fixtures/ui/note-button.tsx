import { useState } from "react";
import { useNotes, useStartNote, type ReplyButtonProps } from "./api";

export default function NoteButton({ openSheet, ReplyButton, ...reply }: ReplyButtonProps) {
  const { notes, refresh } = useNotes();
  const { start, starting } = useStartNote();
  const [failed, setFailed] = useState(false);
  if (notes === undefined) return null;
  const open = () => openSheet("reply-notes/note", reply.replyId);
  if (notes.some((note) => note.replyId === reply.replyId)) return <ReplyButton onClick={open}>Open note</ReplyButton>;
  const begin = () =>
    void start(reply).then(
      () => {
        refresh();
        open();
      },
      () => setFailed(true),
    );
  return (
    <ReplyButton onClick={begin} disabled={starting}>
      {failed ? "Couldn't start. Try again" : "Start note"}
    </ReplyButton>
  );
}
