/** What the user is shown before a change: every argument that is sent, in words where Linear has them. */
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import type { Change } from "./schema";

export type Args = Record<string, any>;
export interface Card extends Pick<Change, "issue" | "title" | "url" | "lines"> {
  readonly prompt: string;
}

const ASKS = { CreateIssue: "Create this issue in Linear?", UpdateIssue: "Change this issue in Linear?", PostComment: "Post this comment in Linear?" } as const;
/** What an id names, for the arguments that hold one. */
const TYPES: Record<string, string> = { assignee: "User", delegate: "User", team: "Team", project: "Project", parent: "Issue", state: "WorkflowState", cycle: "Cycle", milestone: "ProjectMilestone" };
/** Where an issue holds what a change replaces. */
const BEFORE: Record<string, string> = { state: "status", priority: "priority", assignee: "assignee", dueDate: "dueDate", title: "title" };

/** A character nobody sees is written as its code, so nothing hides from whoever approves. */
const visible = (text: string) => text.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
const oneLine = (text: string) => visible(text).replace(/\n/g, "\\n");
/** What a card says about an issue. */
const ISSUE = { identifier: true, title: true, url: true, status: true, priority: true, assignee: true, dueDate: true };
const heading = (name: string) => name[0]!.toUpperCase() + name.slice(1).replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
const nameOf = (entity: Args) => [entity.identifier, entity.title ?? entity.name].filter(Boolean).join(" ") || String(entity.id);

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The arguments that hold an id: `id`, `ids`, and a relation such as `isBlockedBy`. */
const HOLDS_ID = /^(ids?|is[A-Z]\w*|unrelatedTo)$/;

/** `args` with each text that is an id as `change` has it. */
function withIds(value: unknown, change: (id: string) => string, holds = false): any {
  if (typeof value === "string") return holds ? change(value) : value;
  if (Array.isArray(value)) return value.map((one) => withIds(one, change, holds));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, name === "formFieldValues" ? one : withIds(one, change, HOLDS_ID.test(name))]));
}

/** What is sent for `args`, with the id of each issue named by its number, which Linear itself would refuse, and those numbers by id. */
export interface Sent {
  readonly args: Args;
  readonly numbers: ReadonlyMap<string, string>;
}
/** Throws what the model can put right itself, so the user is never asked about a change that Linear would refuse for it. */
export async function sentFor(linear: MCPManager, tool: Change["tool"], args: Args, signal?: AbortSignal): Promise<Sent> {
  if (tool === "CreateIssue" && !args.team && !args.template) throw new Error("Nothing was sent: name the team, such as { key: \"ENG\" }. If you can't tell which, ask the user.");
  const named = new Set<string>();
  withIds(args, (id) => (named.add(id), id));
  const numbers = [...named].filter((id) => /^[a-z]\w*-\d+$/i.test(id));
  const wrong = [...named].find((id) => !UUID.test(id) && !numbers.includes(id));
  if (wrong !== undefined) throw new Error(`Nothing was sent: "${wrong}" isn't an id. Look up the id first.`);
  const ids = new Map(
    await Promise.all(
      numbers.map(async (number) => {
        const answer = (await linear.callTool("mcp__linear__RetrieveEntities", { entities: [{ type: "Issue", id: number }], selectByType: { Issue: { identifier: true } } }, { signal })) as Args;
        const id: unknown = answer.structuredContent?.entities?.[0]?.id;
        if (typeof id !== "string") throw new Error(`Nothing was sent: Linear has no issue ${number}.`);
        return [number, id] as const;
      }),
    ),
  );
  return { args: withIds(args, (id) => ids.get(id) ?? id), numbers: new Map([...ids].map(([number, id]) => [id, number])) };
}

/** `lines` with what Linear answers the issue now holds, where a change was asked for in other words, such as `{ type: "started" }`. */
export const linesAfter = (lines: string[], issue: Args): string[] =>
  Object.entries(BEFORE).reduce((all, [name, field]) => {
    const value = issue[field]?.name ?? issue[field];
    if (name === "title" || typeof value !== "string") return all;
    return all.map((line) => (line.startsWith(`${heading(name)}: `) ? `${line.slice(0, line.includes(" → ") ? line.lastIndexOf(" → ") + 3 : heading(name).length + 2)}${oneLine(value)}` : line));
  }, lines);

export async function cardOf(linear: MCPManager, tool: Change["tool"], { args, numbers }: Sent, signal?: AbortSignal): Promise<Card> {
  const about = args.issue?.id ?? args.target?.id;
  const ids = Object.entries(TYPES).flatMap(([name, type]) => (typeof args[name]?.id === "string" ? [{ type, id: args[name].id as string }] : []));
  const entities = [...(about === undefined ? [] : [{ type: "Issue", id: about }]), ...ids];
  const answer = entities.length === 0 ? {} : ((await linear.callTool("mcp__linear__RetrieveEntities", { entities, selectByType: { Issue: ISSUE } }, { signal })) as Args);
  const found = new Map<string, Args>(((answer.structuredContent?.entities ?? []) as Args[]).map((entity) => [entity.id, entity]));
  const now = found.get(about);
  if (about !== undefined && now === undefined) throw new Error("Nothing was sent: Linear has no issue with that id.");

  /** `{ name: "Done" }` as Done, and an id as what it names. Anything else is shown as it is sent. */
  const words = (value: unknown): string => {
    if (value === null || value === undefined || value === "") return "none";
    if (typeof value !== "object") return oneLine(String(value));
    const { id } = value as Args;
    const entity = found.get(id);
    if (entity !== undefined) return oneLine(nameOf(entity));
    const [only, ...more] = Object.values(value);
    return !Array.isArray(value) && more.length === 0 && typeof only !== "object" ? oneLine(String(only)) : oneLine([...numbers].reduce((text, [one, number]) => text.replaceAll(one, number), JSON.stringify(value)));
  };
  const was = (name: string) => {
    const before = now?.[BEFORE[name] ?? ""];
    return tool === "UpdateIssue" && BEFORE[name] !== undefined && now !== undefined ? `${words(before?.name ?? before)} → ` : "";
  };

  const title = now === undefined ? String(args.title ?? about ?? "") : now.title;
  const rest = Object.entries(args).filter(([name]) => name !== "issue" && name !== "target" && !(name === "title" && tool === "CreateIssue"));
  const lines = rest.filter(([name]) => name !== "body" && !(name === "description" && typeof args.description === "string")).map(([name, value]) => `${heading(name)}: ${was(name)}${words(value)}`);
  // A comment is on its issue as a whole, unless it names a place in it.
  if (args.target?.anchor !== undefined) lines.push(`Beside: ${words(args.target.anchor)}`);
  const long = args.body ?? (typeof args.description === "string" ? args.description : undefined);
  const body = [oneLine(now === undefined ? title : nameOf(now)), ...lines, ...(long === undefined ? [] : ["", visible(long)])].join("\n");
  // Longer than any run of backticks inside, so nothing can close the block.
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return { issue: now?.identifier ?? null, title: oneLine(title), url: now?.url ?? null, lines, prompt: `${ASKS[tool]}\n\n${fence}text\n${body}\n${fence}` };
}
