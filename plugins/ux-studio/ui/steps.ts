/** What UX Studio is doing and did, in a few words, from the tools it uses. Pure, so it can be read without a page. */

/** While a tool runs, and once it ran. Two tools with the same words are one step. */
const WORDS: Readonly<Record<string, readonly [now: string, done: string]>> = {
  drawUxIdeas: ["Writing the brief", "wrote the brief"],
  createTask: ["Handing it to a coding agent", "handed it to a coding agent"],
  chooseUxIdeas: ["Marking what to build", ""],
  askUser: ["Asking you", ""],
};

export interface Used {
  readonly type: string;
  readonly blockName?: string;
  readonly status?: string;
}
const tools = (items: readonly Used[]) => items.filter((item) => item.type === "tool_output" && item.blockName !== undefined);

/** What it does now. Between two tools it thinks. */
export function doing(items: readonly Used[]): string {
  const last = tools(items).at(-1);
  return last?.status === "in_progress" ? (WORDS[last.blockName!]?.[0] ?? "Using a tool") : "Thinking";
}

/** What it did, as one sentence, or "" for nothing worth a line. */
export function did(items: readonly Used[]): string {
  const done = [...new Set(tools(items).flatMap((item) => (item.status === "in_progress" ? [] : [WORDS[item.blockName!]?.[1] ?? "used a tool"])))].filter((one) => one !== "");
  if (done.length === 0) return "";
  const all = done.length === 1 ? done[0]! : `${done.slice(0, -1).join(", ")} and ${done.at(-1)}`;
  return all.charAt(0).toUpperCase() + all.slice(1);
}

/** `ms` as a clock counts it: "8s", "1m 40s". */
export function lasting(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** Whether a turn stopped for the user to approve or answer. It also stops for a teammate's reply, which the user can't give. */
export const asksUser = (stop: { readonly reason: string }): boolean => stop.reason === "user_approval" || stop.reason === "user_input";

const ABOUT = /^About idea (i[\w-]+), which is on my screen:(\n\n|$)/;
/** The words with the idea they are about, by its id: its title is a coding agent's words, and this goes out as the user's. */
export const aboutIdea = (text: string, idea: string | undefined): string => (idea === undefined ? text : `About idea ${idea}, which is on my screen:\n\n${text}`);
/** The idea named that way, and the words alone. */
export function readAbout(text: string): { readonly idea?: string; readonly words: string } {
  const found = ABOUT.exec(text);
  return found === null ? { words: text } : { idea: found[1]!, words: text.slice(found[0].length) };
}

/** What this reads of a conversation's line. */
interface Line {
  readonly kind: string;
  readonly id: string;
  readonly requestId: string;
  readonly items?: readonly unknown[];
  readonly item?: object;
}
const says = ({ item }: Line) => ((item as { content: readonly { text?: string }[] }).content).some((part) => part.text === undefined || part.text.trim() !== "");
/** An answer is one message, opened before its first tool runs. So its steps go over it, as one line, and it isn't there before its first word. */
export function inOrder<T extends Line>(lines: readonly T[]): T[] {
  const out: T[] = [];
  /** Each turn's steps so far. */
  const steps = new Map<string, T>();
  for (const line of lines) {
    if (line.kind === "assistant" && !says(line)) continue;
    const before = steps.get(line.requestId);
    if (line.kind !== "steps") out.push(line);
    else {
      const all = before === undefined ? line : { ...line, id: before.id, items: [...before.items!, ...line.items!] };
      steps.set(line.requestId, all);
      const answer = out.findIndex((one) => one.requestId === line.requestId && one.kind === "assistant");
      if (before !== undefined) out[out.indexOf(before)] = all;
      else out.splice(answer === -1 ? out.length : answer, 0, all);
    }
  }
  return out;
}
