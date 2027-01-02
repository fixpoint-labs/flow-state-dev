// FIX-3539.
/** What an item asks its user, with the ways to answer it: the same on the item's page and on its card in a conversation. Both read the one record, so an answer in either clears it in both. */
import { useState } from "react";
import type { WorkItem } from "@flow-state-dev/work-items/browser";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { useItemActions } from "../../lib/work-items";
import { NoteBox } from "../task-parts";
import { Button } from "../ui/button";

/** The open question and its answers; nothing when none is open. */
export function ItemQuestion({ item, me }: { item: WorkItem; me: string }) {
  const { act, busy, problem } = useItemActions();
  const [words, setWords] = useState("");
  const { question } = item;
  if (question === null) return null;
  const answer = (said: string) => void act("answer", { type: item.type, key: item.key, number: question.number, answer: said }).then((answered) => answered !== undefined && setWords(""));
  const error = problem === null ? null : <p role="alert" className="text-xs text-destructive">{problem}</p>;
  return (
    <div data-item-question={question.number} className="flex flex-col gap-2">
      <MarkdownText compact text={question.text} />
      {item.forUser !== me ? (
        <p className="text-xs text-text-2">It waits for {item.forUser ?? "whoever starts it"}.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {question.options.map((option, at) => (
              <Button key={option} size="sm" variant={at === 0 ? "default" : "outline"} disabled={busy} onClick={() => answer(option)} className="h-auto min-h-8 whitespace-normal">
                {option}
              </Button>
            ))}
          </div>
          {question.ownWords ? (
            <NoteBox words={words} setWords={setWords} label="Your answer" placeholder={question.options.length === 0 ? "Your answer" : "Or answer in your own words"} pending={busy} error={problem} send={() => answer(words.trim())}>
              {words.trim() === "" ? null : (
                <Button size="sm" disabled={busy} onClick={() => answer(words.trim())}>
                  Send answer
                </Button>
              )}
            </NoteBox>
          ) : (
            error
          )}
        </>
      )}
    </div>
  );
}

/** A goal somebody proposed for an item, which counts only once its user says yes to that text; nothing when there's none. */
export function ProposedGoal({ item, me }: { item: WorkItem; me: string }) {
  const { act, busy, problem } = useItemActions();
  const { proposedGoal: goal } = item;
  if (goal === null) return null;
  const answer = (yes: boolean) => void act("answerGoal", { type: item.type, key: item.key, text: goal.text, replaces: goal.replaces, yes });
  return (
    <div data-item-proposed-goal className="flex flex-col gap-2">
      <p className="text-xs text-text-2">{goal.by === me ? "Your item's orchestrator" : goal.by} wants to change the goal to:</p>
      <MarkdownText compact text={goal.text} />
      {goal.why === null ? null : <p className="text-xs text-text-2">Why: {goal.why}</p>}
      {item.forUser !== me ? (
        <p className="text-xs text-text-2">It waits for a yes from {item.forUser ?? "whoever starts it"}.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => answer(true)}>
            Use this goal
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => answer(false)}>
            Keep the old one
          </Button>
        </div>
      )}
      {problem === null ? null : <p role="alert" className="text-xs text-destructive">{problem}</p>}
    </div>
  );
}
