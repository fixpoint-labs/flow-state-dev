/** What came out of the open conversation, in the panel beside it (`teammates.panelTabs`). */
import { useMemo, type ComponentType, type ReactNode } from "react";
import { SHEET, useList } from "./api";
import { Sign, when } from "./bits";
import { useKinds } from "./kinds";
import type { MainScreenLinks } from "./shared/main-screen";
import { useLive } from "./shared/page";
import { Loading, Problem } from "./shared/parts";
import "./artifacts.css";

interface TabProps extends MainScreenLinks {
  readonly sessionId: string;
  readonly SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }>;
}

export default function ConversationTab({ sessionId, openPage, SheetItem }: TabProps) {
  const { artifacts, failed, refresh } = useList();
  const kinds = useKinds();
  // A task filed here runs in a conversation of its own, and what it made belongs here too.
  const { value: tasks } = useLive<readonly { run?: { sessionId?: string } | null }[]>("workforce-roster", "conversationBoard", { sessionId });
  const from = useMemo(() => new Set([sessionId, ...(tasks ?? []).flatMap((task) => task.run?.sessionId ?? [])]), [sessionId, tasks]);
  const here = artifacts?.filter((one) => one.sessions.some((session) => from.has(session)));
  return (
    <div className="af-root af-tab">
      {failed === undefined ? null : <Problem onRetry={refresh}>{here === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
      {here === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : here.length === 0 ? (
        <p className="af-quiet">Nothing kept from this conversation yet. Point at a longer reply and press Save to Artifacts.</p>
      ) : (
        here.map((one) => {
          const inside = (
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
          );
          return openPage === undefined ? (
            <SheetItem key={one.id} sheet={SHEET} item={one.id} label={one.title}>
              {inside}
            </SheetItem>
          ) : (
            <button key={one.id} type="button" className="af-open" onClick={() => openPage("artifacts", one.id)}>
              {inside}
            </button>
          );
        })
      )}
    </div>
  );
}
