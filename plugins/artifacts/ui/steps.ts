/** What Maker is doing and did, in a few words, from the tools it uses. Pure, so it can be read without a page. */

/** While a tool runs, and once it ran. Two tools with the same words are one step. */
const WORDS: Readonly<Record<string, readonly [now: string, done: string]>> = {
  listArtifacts: ["Looking through your artifacts", "looked through your artifacts"],
  readArtifact: ["Reading it", "read it"],
  searchArtifact: ["Reading it", "read it"],
  editArtifact: ["Making the change", "made the change"],
  saveArtifact: ["Writing it", "wrote it"],
  readTemplate: ["Reading the template", "read the template"],
  makeFromTemplate: ["Making it from the template", "made it from the template"],
  handToCoder: ["Writing down what to make", ""],
  createTask: ["Handing it over", ""],
  getTask: ["Looking how it goes", ""],
  globProjectSource: ["Looking through your project", "looked through your project"],
  readProjectSource: ["Looking through your project", "looked through your project"],
  grepProjectSource: ["Looking through your project", "looked through your project"],
  answerComments: ["Answering your comments", "answered your comments"],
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

const FROM = /^From version \d+, which is on my screen:\n\n/;
/** The words with the older version they are about, when the newest isn't on screen. */
export const fromVersion = (text: string, older: number | undefined): string => (older === undefined ? text : `From version ${older}, which is on my screen:\n\n${text}`);
const ANSWER = "Answer with one call of answerComments. ";
/** What the user's comments are sent with, up to their own words. */
const COMMENTS = /^Change artifact \S+, starting from its newest version[^\n]* Answer with one call of answerComments\. [^\n]*\n\n/;
/** `text`, with the part of the document each comment in it is about right over that comment. */
function withParts(text: string): string {
  const line = COMMENTS.exec(text)?.[0];
  if (line === undefined) return text;
  const parts = line.slice(line.indexOf(ANSWER) + ANSWER.length).trim();
  let words = text.slice(line.length);
  let [from, to] = [0, 0];
  for (let n = 1; parts.startsWith(`${n}: `, from); n += 1) {
    const next = parts.slice(from).search(new RegExp(` ${n + 1}: (?:In the |On the whole document)`));
    const part = parts.slice(from + `${n}: `.length, next < 0 ? undefined : from + next).replace(/\.$/, "");
    const gap = n === 1 ? 0 : words.indexOf(`\n\n${n}. `, to);
    if (gap < 0) break;
    const at = n === 1 ? 0 : gap + 2;
    const over = `${n === 1 && next < 0 ? "" : `${n}. `}${part}:\n`;
    words = words.slice(0, at) + over + words.slice(at + `${n}. `.length);
    to = at + over.length;
    if (next < 0) break;
    from += next + 1;
  }
  return words;
}
/** The version named that way, and the words alone. */
export function readFrom(text: string): { readonly older?: number; readonly words: string } {
  const line = FROM.exec(text)?.[0];
  return line === undefined ? { words: withParts(text) } : { older: Number(/\d+/.exec(line)![0]), words: text.slice(line.length) };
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
