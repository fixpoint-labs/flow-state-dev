/** Over a conversation (`workstation.sheets`): look into one reply without leaving it. */
import { useEffect, useMemo, useState } from "react";
import { Button, Loading, Problem, Screen, errorText, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { type Event, line, type Timeline } from "./rules";
import { readTimeline, useInvestigate, useNames, useShown } from "./api";
import { FindingView } from "./finding";
import { ReportForm } from "./report-form";
import "./task-monitor.css";

function parsed(item: string | undefined): [string, string, string] | undefined {
  try {
    const read: unknown = JSON.parse(item ?? "");
    return Array.isArray(read) && read.length === 3 && read.every((one) => typeof one === "string") ? (read as [string, string, string]) : undefined;
  } catch {
    return undefined;
  }
}

export default function ReportSheet({ item, openPage, openTask, openTeammate }: WorkstationLinks & { item?: string }) {
  const about = useMemo(() => parsed(item), [item]);
  const client = useClient();
  const names = useNames();
  const { value, refresh } = useShown();
  const investigate = useInvestigate();
  const [timeline, setTimeline] = useState<Timeline>();
  const [problem, setProblem] = useState<string>();
  const [id, setId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const sessionId = about?.[1];
  useEffect(() => {
    if (sessionId === undefined) return;
    let live = true;
    readTimeline(client, sessionId).then(
      (read) => live && setTimeline(read),
      (error: unknown) => live && setProblem(errorText(error)),
    );
    return () => void (live = false);
  }, [client, sessionId]);

  if (about === undefined) return <Screen accent="coral" className="tkm-root">{<Problem>That reply can’t be found.</Problem>}</Screen>;
  const [worker, session, replyId] = about;
  const reply: Event | undefined = timeline?.events.find((event) => event.id === replyId) ?? timeline?.events.filter((event) => event.kind === "reply").at(-1);
  const task = timeline?.events.find((event) => event.turn === reply?.turn && event.turn !== "" && event.taskId !== undefined)?.taskId ?? "";
  const found = value?.cases.find((one) => one.id === id);
  const send = async (area: Parameters<typeof investigate>[0]["area"], note: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await investigate({ area, note, sessionId: session, worker, turn: reply?.turn ?? "", taskId: task, title: line(reply?.text ?? "", 120) }, setId);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  return (
    <Screen accent="coral" className="tkm-root">
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {timeline === undefined ? (
        problem === undefined ? <Loading /> : null
      ) : (
        <>
          <blockquote className="tkm-about">{line(reply?.text ?? "", 280)}</blockquote>
          {found !== undefined ? (
            <>
              <FindingView one={found} fix={value?.fixes.find((fix) => fix.caseId === found.id)} name={names(worker)} sample={false} refresh={refresh} openTask={openTask} openTeammate={openTeammate} onAsked={() => openPage("task-monitor", found.id)} />
              <div className="tkm-actions">
                <Button look="quiet" onClick={() => openPage("task-monitor", found.id)}>
                  See it in Task Monitor
                </Button>
              </div>
            </>
          ) : busy ? (
            <Loading label="Reading the conversation" />
          ) : (
            <ReportForm busy={busy} onSend={(area, note) => void send(area, note)} />
          )}
        </>
      )}
    </Screen>
  );
}
