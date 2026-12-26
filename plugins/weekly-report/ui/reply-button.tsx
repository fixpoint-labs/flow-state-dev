/** "Add to weekly report" under a reply (`teammates.replyButtons`): work done in a conversation never becomes a task, so the user keeps it by hand. */
import { type ComponentType, type ReactNode, useState } from "react";
import { useHold, useShelf } from "./api";
import { type Fact, LONGEST, weekOf } from "./rules";
import { short } from "./history";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";

interface Props extends MainScreenLinks {
  readonly workerId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

/** The first sentence of a reply, without its Markdown. */
export function opening(text: string): string {
  const line = text.replace(/```[\s\S]*?(```|$)/g, " ").split("\n").map((one) => one.replace(/^[\s#>*+-]+|^\s*\d+[.)]\s+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim()).find((one) => /\p{L}/u.test(one)) ?? "A reply";
  const sentence = /^.{20,}?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  return short(sentence.replace(/[.:]$/, ""), LONGEST.line);
}

export default function KeepButton({ workerId, replyId, text, ReplyButton, ...links }: Props) {
  const { value, refresh } = useShelf();
  const hold = useHold();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  if (value === undefined || text.trim() === "") return null;
  const key = `reply:${replyId}`;
  const kept = value.held.find((one) => one.fact.key === key);
  if (kept !== undefined) {
    const open = mainScreenOpener(links, "weekly-report");
    return (
      <ReplyButton disabled={open === undefined} onClick={() => open?.(kept.week ?? undefined)}>
        In weekly report
      </ReplyButton>
    );
  }
  const keep = async () => {
    setState("busy");
    const fact: Fact = { key, kind: "reply", at: Date.now(), title: opening(text), words: short(text, LONGEST.words), who: workerId, times: 1, task: null };
    try {
      await hold(weekOf(Date.now()), fact, true);
      refresh();
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  return (
    <ReplyButton disabled={state === "busy"} onClick={() => void keep()}>
      {state === "failed" ? "Not added. Try again" : "Add to weekly report"}
    </ReplyButton>
  );
}
