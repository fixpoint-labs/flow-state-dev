/** The plugin's sheet: the team, its tasks, and a button that asks Writer something, all through Workforce's own client. */
import { useMemo, useState } from "react";
import { useClient, useView } from "@flow-state-dev/react";
import { createWorkforceClient, inboxViewRef, rosterView } from "@flow-state-dev/workforce/browser";

const WRITER = "teammates.writer";

export default function TeamSheet() {
  const client = useClient();
  const workforce = useMemo(() => createWorkforceClient(client), [client]);
  const team = useView(rosterView).value ?? [];
  const tasks = useView(inboxViewRef, { done: true }).value?.tasks ?? [];
  const [failed, setFailed] = useState<string>();
  const ask = async () => {
    const session = await workforce.ensureWorkerSession({ worker: WRITER });
    await workforce.send(session.id, "What did you finish this week?");
  };
  return (
    <>
      <ul>
        {team.map((mate) => (
          <li key={mate.id} data-mate={mate.id}>
            {mate.name ?? mate.id}
          </li>
        ))}
      </ul>
      <ul>
        {tasks.map((task) => (
          <li key={task.id} data-task={task.status}>
            {task.title}
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => void ask().catch((error: unknown) => setFailed(String(error)))}>
        Ask Writer
      </button>
      {failed === undefined ? null : <p role="alert">{failed}</p>}
    </>
  );
}
