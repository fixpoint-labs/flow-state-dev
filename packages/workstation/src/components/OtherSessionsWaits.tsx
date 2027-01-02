/**
 * What a teammate's tasks in its other sessions wait on you for, at the end of its main conversation: a group
 * chat it works in or a session you started files tasks on a board of its own, and their cards are drawn there,
 * where you may not be looking. Each is the same card (`WaitingCard`), so an answer here is the answer there.
 *
 * They stay at the end, whatever is said after: no line of this conversation is about them, so none marks
 * their place. One card per wait, and it goes once the board says it is answered.
 */
import { useState, type ReactNode } from "react";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useTasks } from "../app";
import { useNeeds } from "../lib/status";
import { taskStatus } from "../lib/task";
import { WaitingCard } from "./WaitingCard";

interface CardProps {
  /** Who asks, as the card names it. */
  whoOf: (task: CodingBoardTask) => string;
  /** Open the task's popup, in the session that filed it. */
  onOpen: (sessionId: string, taskId: string) => void;
}

/** The cards, under one quiet label; nothing while nothing waits. */
export function OtherSessionsWaits({ workerId, sessionId, ...card }: { workerId: string; sessionId: string } & CardProps): ReactNode {
  const needs = useNeeds() ?? [];
  const sessions = [...new Set(needs.filter((need) => need.worker === workerId && need.item === undefined && need.sessionId !== sessionId).map((need) => need.sessionId))];
  if (sessions.length === 0) return null;
  return (
    <section aria-label="Waiting on you in other sessions" data-other-waits className="mt-4 flex flex-col gap-2">
      <p className="text-xs text-text-3">Waiting on you in other sessions</p>
      {sessions.map((id) => (
        <SessionWaits key={id} sessionId={id} {...card} />
      ))}
    </section>
  );
}

/** One session's cards. What you answered shows until the board's next read drops the wait. */
function SessionWaits({ sessionId, whoOf, onOpen }: { sessionId: string } & CardProps) {
  const tasks = useTasks(sessionId).value ?? [];
  const [answers, setAnswers] = useState<Readonly<Record<string, string>>>({});
  return tasks
    .filter((task) => taskStatus(task) === "running")
    .flatMap((task) =>
      task.asks.map((hold) => {
        const key = `${task.id}:${hold.id}`;
        return (
          <WaitingCard
            key={key}
            task={task}
            hold={hold as InboxHold}
            sessionId={sessionId}
            who={whoOf(task)}
            answered={answers[key]}
            onAnswered={(line) => setAnswers((was) => ({ ...was, [key]: line }))}
            onOpen={() => onOpen(sessionId, task.id)}
          />
        );
      }),
    );
}
