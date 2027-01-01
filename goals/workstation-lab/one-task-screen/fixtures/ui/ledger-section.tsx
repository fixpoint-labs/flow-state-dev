/**
 * The `ledger` plugin's section: it says which task it was drawn under. Like the app kit's `Announce`, it also
 * holds words for a screen reader, hidden by being taken out of the sheet's flow.
 */
export default function LedgerSection({ taskId }: { taskId: string }) {
  return (
    <>
      <p data-ledger={taskId}>The ledger has this task as {taskId}.</p>
      <div role="status" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden" }} />
    </>
  );
}
