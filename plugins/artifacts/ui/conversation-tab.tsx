/** What came out of the open conversation, in the panel beside it (`workstation.panelTabs`). */
import { useMemo } from "react";
import { Loading, Problem, Screen, useLive } from "@flow-state-dev/workstation/plugin-ui";
import { useList } from "./api";
import { Sign, when } from "./bits";
import { useKinds } from "./kinds";
import "./artifacts.css";

interface TabProps {
  readonly sessionId: string;
  readonly openPage: (key: string, item?: string) => void;
}

export default function ConversationTab({ sessionId, openPage }: TabProps) {
  const { artifacts, failed, refresh } = useList();
  const kinds = useKinds();
  // A task filed here runs in a conversation of its own, and what it made belongs here too.
  const { value: tasks } = useLive<readonly { run?: { sessionId?: string } | null }[]>("workforce-roster", "conversationBoard", { sessionId });
  const from = useMemo(() => new Set([sessionId, ...(tasks ?? []).flatMap((task) => task.run?.sessionId ?? [])]), [sessionId, tasks]);
  const here = artifacts?.filter((one) => one.sessions.some((session) => from.has(session)));
  return (
    <Screen accent="teal" className="af-root af-tab">
      {failed === undefined ? null : <Problem onRetry={refresh}>{here === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
      {here === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : here.length === 0 ? (
        <p className="af-quiet">Nothing kept from this conversation yet. Point at a longer reply and press Save to Artifacts.</p>
      ) : (
        here.map((one) => {
          return (
            <button key={one.id} type="button" className="af-open" onClick={() => openPage("artifacts", one.id)}>
              <span className="af-tab-item">
                <Sign kind={one.kind} />
                <span className="af-title">
                  <span>{one.title}</span>
                  <span className="af-quiet">
                    {kinds.find((kind) => kind.id === one.kind)?.title ?? "Unknown kind"}
                    {one.n === 1 ? "" : `, version ${one.n}`}, {when(one.at)}
                  </span>
                </span>
              </span>
            </button>
          );
        })
      )}
    </Screen>
  );
}
