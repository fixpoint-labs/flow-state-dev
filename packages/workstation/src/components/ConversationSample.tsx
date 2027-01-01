/**
 * A coding task, a teammate's task and a message to a teammate, made up, as a
 * conversation draws them: what the Conversations settings show while you choose.
 */
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { DataItem } from "@flow-state-dev/core/items";
import { SENT_MESSAGE_DATA_TYPE } from "@flow-state-dev/workforce/browser";
import { LineContext } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { useState } from "react";
import { lookOf } from "../lib/looks";
import { Avatar } from "./Avatar";
import { MessageSentLine } from "./lines";
import { TaskCard } from "./TaskCard";

const NAMES: Readonly<Record<string, string>> = { researcher: "Researcher", writer: "Writer" };
const nameOf = (id: string) => NAMES[id] ?? id;
const avatarOf = (id: string) => <Avatar look={lookOf({ id, name: nameOf(id) })} size="sm" />;

const task = (fields: Pick<CodingBoardTask, "id" | "title" | "status" | "assignee"> & Partial<CodingBoardTask>): CodingBoardTask => ({
  goal: fields.title, attempts: 1, asks: [], harness: null, modelRefused: null, review: null, landed: null, error: null, pullRequests: [], runFlow: null, detail: null, report: null, ...fields,
});
const COUNTED = task({ id: "count", title: "Count who asked for the import", status: "done", assignee: "researcher" });
const TOLD = { id: "told", type: "data", dataType: SENT_MESSAGE_DATA_TYPE, value: { to: "writer", text: "Hold the opening line until the count is in.", messageId: "told" } } as unknown as DataItem;

export function ConversationSample() {
  // Under way since five minutes before it is first drawn.
  const [fix] = useState(() => task({ id: "fix", title: "Fix the import button", status: "in_progress", assignee: "coder", harness: "claude-code", leaseUntil: Date.now() + 86_400_000, startedAt: Date.now() - 300_000 }));
  return (
    // Only to look at: nothing in it can be pressed or tabbed to.
    <div inert data-conversation-sample className="flex flex-col gap-1 rounded-lg border border-border bg-background p-4">
      <LineContext.Provider value={{ nameOf, avatarOf }}>
        <TaskCard task={fix} nameOf={nameOf} coding onOpen={() => undefined} />
        <TaskCard task={COUNTED} nameOf={nameOf} avatar={avatarOf("researcher")} onOpen={() => undefined} />
        <MessageSentLine item={TOLD} />
      </LineContext.Provider>
    </div>
  );
}
