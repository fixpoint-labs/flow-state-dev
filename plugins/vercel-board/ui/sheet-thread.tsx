/** One thread of the board, as it is there now, in the sheet beside Board Relay's panel (`workstation.sheets`). */
import { Loading, type WorkstationSheetProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Message } from "./api";
import { Panel, TASK, useAsked, when, words } from "./panel";

export default function ThreadSheet({ item }: WorkstationSheetProps) {
  return item === undefined ? null : <Panel>{() => <Read id={item} />}</Panel>;
}

function Read({ id }: { id: string }) {
  const { value, waiting, problem, foot } = useAsked<{ messages: Message[]; earlier: number }>("thread", { id });
  return (
    <>
      {problem}
      {waiting ? <Loading label="Reading the thread" /> : null}
      {value?.messages.map((message, n) => (
        <article key={message.id}>
          <p className="vbd-soft">
            <b>{message.handle}</b> · {when(message.at)}
            {message.task === null ? null : ` · ${TASK[message.task] ?? "Task"}`}
          </p>
          <p className="vbd-text">{words(message.text)}</p>
          {n === 0 && value.earlier > 0 ? <p className="vbd-soft">{value.earlier} earlier replies are on the board.</p> : null}
        </article>
      ))}
      <p className="vbd-soft">To answer, ask Board Relay in the conversation.</p>
      {foot}
    </>
  );
}
