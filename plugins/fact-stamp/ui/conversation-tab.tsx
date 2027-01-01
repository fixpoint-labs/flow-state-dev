/** The facts of the document a conversation is about, in the panel beside it (`workstation.panelTabs`). */
import { type ComponentType, type ReactNode, useMemo, useState } from "react";
import { Button, Loading, Problem, Screen, useLive } from "@flow-state-dev/workstation/plugin-ui";
import { useDocument } from "./api";
import { Panel } from "./panel";

interface TabProps {
  readonly sessionId: string;
  readonly openPage: (key: string, item?: string) => void;
  readonly SheetItem: ComponentType<{ sheet: string; item: string; children: ReactNode }>;
}
type Listed = { readonly id: string; readonly title: string; readonly kind: string; readonly sample: boolean; readonly sessions: readonly string[] };

export default function ConversationTab({ sessionId, openPage, SheetItem }: TabProps) {
  const { value, failed, refresh } = useLive<{ artifacts: readonly Listed[] }>("artifacts", "list");
  // A task filed here runs in a conversation of its own, and what it made belongs here too.
  const { value: tasks } = useLive<readonly { run?: { sessionId?: string } | null }[]>("workforce-roster", "conversationBoard", { sessionId });
  const documents = useMemo(() => {
    const from = new Set([sessionId, ...(tasks ?? []).flatMap((task) => task.run?.sessionId ?? [])]);
    return value?.artifacts.filter((one) => one.kind === "document" && !one.sample && one.sessions.some((session) => from.has(session)));
  }, [value, tasks, sessionId]);
  const [picked, setPicked] = useState<string>();
  // The newest change first: the one being worked on.
  const chosen = documents?.find((one) => one.id === picked) ?? documents?.[0];
  if (documents === undefined) return <Screen accent="rose" className="fs-root fs-tab">{failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>}</Screen>;
  if (chosen === undefined)
    return (
      <Screen accent="rose" className="fs-root fs-tab">
        <p className="fs-quiet">No document came out of this conversation yet. Once one is saved to Artifacts, its facts are listed here with the source of each.</p>
      </Screen>
    );
  return (
    <Screen accent="rose" className="fs-root fs-tab">
      <div className="fs-acts">
        {documents.length === 1 ? null : (
          <select className="wsp-field" aria-label="Document" value={chosen.id} onChange={(event) => setPicked(event.target.value)}>
            {documents.map((one) => (
              <option key={one.id} value={one.id}>
                {one.title}
              </option>
            ))}
          </select>
        )}
        <Button onClick={() => openPage("artifacts", chosen.id)}>Open the document</Button>
      </div>
      <Tracked key={chosen.id} id={chosen.id} title={chosen.title} Item={SheetItem} />
    </Screen>
  );
}

function Tracked({ id, title, Item }: { id: string; title: string; Item: TabProps["SheetItem"] }) {
  const { document, content } = useDocument(id);
  return document == null || content === undefined ? <Loading /> : <Panel document={document} content={content} Item={Item} title={<h3>Facts in {title}</h3>} />;
}
