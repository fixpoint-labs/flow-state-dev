/** The sheet the team sheet opens another in its place with: the item it was opened on. */
export default function NoteSheet({ item }: { item?: string }) {
  return <p data-note>{item}</p>;
}
