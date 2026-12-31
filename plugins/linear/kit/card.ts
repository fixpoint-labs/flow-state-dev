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

export async function cardOf(linear: MCPManager, tool: Change["tool"], args: Args, signal?: AbortSignal): Promise<Card> {
  const about = args.issue?.id ?? args.target?.id;
  const ids = Object.entries(TYPES).flatMap(([name, type]) => (typeof args[name]?.id === "string" ? [{ type, id: args[name].id as string }] : []));
  const entities = [...(about === undefined ? [] : [{ type: "Issue", id: about }]), ...ids];
  const answer = entities.length === 0 ? {} : ((await linear.callTool("mcp__linear__RetrieveEntities", { entities, selectByType: { Issue: ISSUE } }, { signal })) as Args);
  const found = new Map<string, Args>(((answer.structuredContent?.entities ?? []) as Args[]).map((entity) => [entity.id, entity]));
  const now = found.get(about);

  /** `{ name: "Done" }` as Done, and an id as what it names. Anything else is shown as it is sent. */
  const words = (value: unknown): string => {
    if (value === null || value === undefined || value === "") return "none";
    if (typeof value !== "object") return oneLine(String(value));
    const { id } = value as Args;
    const entity = found.get(id);
    if (entity !== undefined) return oneLine(nameOf(entity));
    const [only, ...more] = Object.values(value);
    return !Array.isArray(value) && more.length === 0 && typeof only !== "object" ? oneLine(String(only)) : oneLine(JSON.stringify(value));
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
