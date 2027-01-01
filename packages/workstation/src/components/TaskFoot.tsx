/**
 * The foot of a task's sheet: one box, and one button that says what pressing
 * it does. What it says is `taskButton`'s (`lib/task-button`), from the task
 * and the words typed; this draws it, sends it, and says what came back.
 *
 * Words are never dropped: they leave the box only once the server took them.
 * Running a task again with words is two sends, in the order the board takes
 * them; when the second fails, the box keeps the words and says so.
 */
import { useRef, useState } from "react";
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { errorText } from "@flow-state-dev/core/helpers";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import type { ReviewAnswer } from "@flow-state-dev/ui/components/review-hold.tsx";
import { holdOf, taskStatus, waitsFor } from "../lib/task";
import { taskButton, type TaskPress } from "../lib/task-button";
import { Fold, NoteBox, type SuggestedRequest } from "./task-parts";

/** The server's calls the button makes. Each rejects with the server's words on a refusal. */
export interface TaskFootCalls {
  /** Resolves to the board's note when it kept the words but no turn started for them. */
  steer: (words: string) => Promise<string | undefined>;
  answer: (words: string) => Promise<void>;
  decide: (approved: boolean) => Promise<void>;
  verdict: (answer: ReviewAnswer) => Promise<void>;
  start: () => Promise<void>;
  retry: () => Promise<void>;
}

/** A quiet way to go on after a task ended: its words, and what a press does, resolving to what to say once it did. */
export interface TaskLink {
  label: string;
  press: (words: string) => Promise<string> | void;
}

const PRIMARY =
  "inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const QUIET =
  "h-9 rounded-md px-1.5 text-sm text-text-2 underline underline-offset-4 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";

/** The region's name, by what the task waits on you for. */
const REGION = { question: "Waiting on you", review: "Your review", approval: "Waiting on you", other: "This task" } as const;

/** Said above the box while its run stopped partway. */
export const STUCK_LINE = "Nothing is working on this task: its run stopped partway.";

/** What the wait the button answers is: a press that landed isn't offered again until this moves on. */
const waitKey = (task: CodingBoardTask): string => holdOf(task)?.id ?? `${task.status}:${task.run?.requestId ?? ""}:${task.updatedAt ?? ""}`;

export function TaskFoot({ task, review, loading, stuck, words, setWords, suggestions, calls, links }: {
  task: CodingBoardTask;
  /** The review it waits on, once it is on screen. */
  review: ReviewDetail | undefined;
  loading: boolean;
  /** Its run stopped partway and nothing else will move it. */
  stuck: boolean;
  words: string;
  setWords: (words: string) => void;
  suggestions: readonly SuggestedRequest[];
  calls: TaskFootCalls;
  links: readonly TaskLink[];
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [saidAt, setSaidAt] = useState<string>();
  const [landed, setLanded] = useState<string>();
  // Words the board already took for the next run, while starting it failed: a second press only starts it.
  const taken = useRef<string | undefined>(undefined);
  const { box, button, other, hint } = taskButton(task, { words, review, loading, stuck });
  const wait = waitKey(task);
  const done = landed === wait;
  const note = words.trim();

  // What the last press came to says nothing of a question or a review that came after it.
  const hold = holdOf(task)?.id;
  const passed = hold !== undefined && hold !== saidAt;
  const run = async (send: () => Promise<string | null>) => {
    if (pending) return;
    setPending(true);
    setSaidAt(hold);
    setError(null);
    setSaid(null);
    try {
      setSaid(await send());
    } catch (failed) {
      setError(errorText(failed));
    } finally {
      setPending(false);
    }
  };
  const retry = async (order: "before" | "after"): Promise<string> => {
    if (order === "before" && note !== "" && taken.current !== note) {
      await calls.steer(note);
      taken.current = note;
    }
    try {
      await calls.retry();
    } catch (failed) {
      if (order === "before" && note !== "") throw new Error(`Your words are kept for its next run, but it didn't start: ${errorText(failed)}`);
      throw failed;
    }
    if (order === "after" && note !== "") {
      try {
        await calls.steer(note);
      } catch (failed) {
        throw new Error(`It runs again, but without your words: ${errorText(failed)} They are still in the box.`);
      }
    }
    taken.current = undefined;
    setWords("");
    setLanded(wait);
    return "Sent back to run again.";
  };
  const press = (what: TaskPress) =>
    run(async () => {
      switch (what.do) {
        case "steer": {
          // The board has these already, from a retry that couldn't start.
          const kept = taken.current === note ? null : await calls.steer(note);
          taken.current = undefined;
          setWords("");
          // Kept, but nothing runs on it yet: say so, rather than "sent".
          return kept ?? "Sent to the task.";
        }
        case "answer":
          await calls.answer(note);
          break;
        case "decide":
          await calls.decide(what.approved);
          break;
        case "verdict":
          await calls.verdict(what.answer);
          break;
        case "start":
          await calls.start();
          break;
        case "retry":
          return retry(what.words);
        case "open":
          return null;
      }
      setWords("");
      setLanded(wait);
      return "Sent.";
    });
  const off = pending || done || button?.off === true;
  const asked = waitsFor(task);
  const prompt = asked === "question" || (asked === "approval" && button?.press.do === "decide") ? holdOf(task)?.ask.prompt : undefined;
  // A run whose session holds no review: what it was held with, folded, since that carries the whole brief.
  const held = asked === "review" && review === undefined && !loading ? holdOf(task)?.ask.prompt : undefined;
  if (box === null && button === null && hint === undefined && links.length === 0) return null;

  const row = (
    <>
      {button === null ? null : button.press.do === "open" && button.press.url !== null ? (
        <a href={button.press.url} target="_blank" rel="noreferrer" data-task-button className={PRIMARY}>
          {button.label}
        </a>
      ) : (
        <button type="button" data-task-button disabled={off} onClick={() => void press(button.press)} className={PRIMARY}>
          {button.label}
        </button>
      )}
      {other === undefined ? null : (
        <button type="button" data-task-other disabled={pending || done} onClick={() => void press(other.press)} className={QUIET}>
          {other.label}
        </button>
      )}
      {links.map((link) => (
        <button
          key={link.label}
          type="button"
          data-task-link
          disabled={pending}
          className={QUIET}
          onClick={() => {
            const sending = link.press(note);
            if (sending === undefined) return;
            void run(async () => {
              const outcome = await sending;
              setWords("");
              return outcome;
            });
          }}
        >
          {link.label}
        </button>
      ))}
      {said === null || passed ? null : (
        <p role="status" data-task-said className="text-xs text-muted-foreground">
          {said}
        </p>
      )}
    </>
  );
  return (
    <section aria-label={asked === undefined ? "This task" : REGION[asked]} data-task-foot={taskStatus(task)} className="flex flex-col gap-2 py-1">
      {stuck ? (
        <p data-task-stuck className="text-sm text-text-2">
          {STUCK_LINE}
        </p>
      ) : null}
      {prompt ? (
        <div data-task-prompt className="flex flex-col items-start gap-1 text-base">
          <span className="rounded-full bg-attention px-1.5 font-mono text-xs leading-4 font-semibold text-attention-foreground">Needs you</span>
          <MarkdownText compact text={prompt} />
        </div>
      ) : null}
      {held ? (
        <Fold data-review-prompt label="What it was held for">
          <MarkdownText compact text={held} />
        </Fold>
      ) : null}
      {box === null ? (
        <>
          <div className="flex flex-wrap items-center gap-2">{row}</div>
          {error === null || passed ? null : (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </>
      ) : (
        <NoteBox
          words={words}
          setWords={(text) => (setSaid(null), setWords(text))}
          label={box}
          placeholder={box}
          suggestions={suggestions}
          pending={pending}
          error={passed ? null : error}
          send={() => (button === null || off ? undefined : void press(button.press))}
          enterSends={button?.press.do === "steer"}
        >
          {row}
        </NoteBox>
      )}
      {hint === undefined || done ? null : (
        <p data-task-hint className="text-xs leading-relaxed text-text-3">
          {hint}
        </p>
      )}
    </section>
  );
}
