/** The plugin's sheet: who is on the team and what they were asked, from Workstation's own live views, each row opening what it names. */
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";

type Links = { openSheet: (key: string, item?: string) => void; openTeammate: (workerId: string) => void; openTask: (task: { sessionId: string; taskId: string }) => void };
type Teammate = { id: string; name: string | null };
type Task = { id: string; ownerSessionId: string; title: string; status: string };

export default function TeamSheet({ openSheet, openTeammate, openTask }: Links) {
  const team = (useView(viewRef("workforce-roster", "roster"), {} as never).value ?? []) as Teammate[];
  const tasks = ((useView(viewRef("workforce-roster", "inbox"), { done: true } as never).value as { tasks: Task[] } | undefined)?.tasks ?? []);
  const row = { display: "block", margin: "6px 0", padding: "6px 10px", border: "1px solid var(--line)", borderRadius: "var(--radius-md)" };
  return (
    <>
      {team.map((mate) => (
        <button key={mate.id} style={row} onClick={() => openTeammate(mate.id)}>
          {mate.name ?? mate.id}
        </button>
      ))}
      <button style={row} onClick={() => openTeammate("teammates.nobody")}>
        Someone who left
      </button>
      {tasks.map((task) => (
        <button key={task.id} style={row} data-status={task.status} onClick={() => openTask({ sessionId: task.ownerSessionId, taskId: task.id })}>
          {task.title}
        </button>
      ))}
      <button style={row} onClick={() => openSheet("team-map/note", "note-3")}>
        Note 3
      </button>
    </>
  );
}
