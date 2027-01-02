/**
 * A plugin's own words for its tools, in its chat: "Wrote the plan" where the registry, which
 * doesn't know the tool, could only name it. A run with none of its tools draws as in every conversation.
 */
import { createContext, useContext, type ComponentProps } from "react";
import type { ItemLine } from "@flow-state-dev/react";
import { CompactSteps, stepsOf } from "@flow-state-dev/ui/components/conversation-lines.tsx";

/** By tool: what it is doing while it runs, and what it did. `""` for what isn't worth a line. */
export type ToolWords = Readonly<Record<string, readonly [now: string, done: string]>>;

const NONE: ToolWords = {};
export const StepWords = createContext<ToolWords>(NONE);

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const joined = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** The words for the call under way at the end of `lines`, when it has any. */
export function wordsNow(lines: readonly ItemLine[], words: ToolWords): string | undefined {
  const last = lines.at(-1);
  const step = last?.kind === "steps" ? stepsOf(last.items, last.ended === true).filter(({ state }) => state === "running").at(-1) : undefined;
  return step === undefined ? undefined : words[step.tool]?.[0] || undefined;
}

export function Steps(props: ComponentProps<typeof CompactSteps>) {
  const words = useContext(StepWords);
  const steps = stepsOf(props.items, props.line?.ended === true);
  if (!steps.some(({ tool }) => tool in words)) return <CompactSteps {...props} />;
  // A call under way is the line under the conversation, and a failed one says so here.
  const did = steps.flatMap(({ tool, text, state }) => {
    const done = words[tool] === undefined ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : words[tool][1];
    return state === "running" || state === "waiting" || done === "" ? [] : [state === "error" ? `${done} (failed)` : done];
  });
  return did.length === 0 ? null : (
    <p data-line="steps" data-state="done">
      {sentence(joined([...new Set(did)]))}
    </p>
  );
}
