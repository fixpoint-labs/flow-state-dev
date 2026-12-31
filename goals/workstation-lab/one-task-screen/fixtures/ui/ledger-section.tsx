/** The `ledger` plugin's section: it says which task it was drawn under. */
export default function LedgerSection({ taskId }: { taskId: string }) {
  return <p data-ledger={taskId}>The ledger has this task as {taskId}.</p>;
}
