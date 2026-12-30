import { useNotes } from "./api";

/** Every note kept on the reply it was opened on: more than one says a button started where it should have opened. */
export default function NoteSheet({ item }: { item?: string }) {
  const { notes } = useNotes();
  return (notes ?? [])
    .filter((note) => note.replyId === item)
    .map((note, at) => (
      <article key={at} data-note>
        <p data-note-from>{`${note.workerId} in ${note.sessionId}`}</p>
        <blockquote>{note.text}</blockquote>
      </article>
    ));
}
