import { type ComponentType, type ReactNode } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";
import { usePageClient } from "./use-client";
type Props = { workerId: string; sessionId: string; openSheet: (k: string, i?: string) => void; SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }> };
export default function Tab({ workerId, sessionId, openSheet, SheetItem }: Props) {
  const client = usePageClient();
  const { value } = useView(viewRef("threads-poc", "list"), {} as never, { client, pollIntervalMs: 1_500 } as never);
  const ids = ((value as { ids?: string[] } | undefined)?.ids ?? []);
  const start = async () => {
    // The teammate's flow, off its main conversation, then what workforce's startSession does.
    const main = await client.sessions.get(sessionId);
    const made = await client.flow(main.flowId ?? main.flowKind).createSession({ state: { workerId } });
    await client.flow("threads-poc").send("add", { id: made.id, from: sessionId }, { sessionId: `tp-${crypto.randomUUID()}` } as never);
    openSheet("threads/thread", made.id);
  };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <button type="button" data-poc="start" onClick={() => void start()}>Start thread</button>
      {ids.map((id, i) => <SheetItem key={id} sheet="threads/thread" item={id} label={`Thread ${i + 1}`}>Thread {i + 1}</SheetItem>)}
    </div>
  );
}
