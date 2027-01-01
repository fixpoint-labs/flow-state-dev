/** What the user is shown before a change: every argument that is sent, in words where Linear has them. */
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import type { Change } from "./schema";

export type Args = Record<string, any>;
export interface Card extends Pick<Change, "issue" | "title" | "url" | "lines"> {
  readonly prompt: string;
  /** The lines with what Linear answered the issue now holds, where the change asked in other words, such as `{ type: "started" }`. */
  readonly linesAfter: (issue: Args) => string[];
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
/** The arguments that hold another issue's id. */
const RELATION = /^(isRelatedTo|isBlocking|isBlockedBy|isDuplicateOf|isDuplicatedBy|unrelatedTo)$/;
const ID = new RegExp(`^ids?$|${RELATION.source}`);
/** Every id in `value` whose argument's name fits `names`. */
const idsIn = (value: unknown, names: RegExp, name = ""): string[] => {
  if (typeof value === "string") return names.test(name) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((one) => idsIn(one, names, name));
  return typeof value === "object" && value !== null ? Object.entries(value).flatMap(([key, one]) => (key === "formFieldValues" ? [] : idsIn(one, names, key))) : [];
};

/**
 * Throws what the model can put right itself, so the user is never asked about a change that Linear would refuse for it.
 * An issue's number gets its id as the answer, for a new call: what the user approves is exactly what is sent.
 */
async function check(linear: MCPManager, tool: Change["tool"], args: Args, signal?: AbortSignal): Promise<void> {
  if (tool === "CreateIssue" && !args.team && !args.template) throw new Error("Nothing was sent: name the team, such as { key: \"ENG\" }. If you can't tell which, ask the user.");
  const wrong = [...new Set(idsIn(args, ID))].filter((id) => !UUID.test(id));
  if (wrong.length === 0) return;
  const said = await Promise.all(
    wrong.map(async (one) => {
      if (!/^[a-z]\w*-\d+$/i.test(one)) return `"${one}" isn't an id, so look it up first`;
      const answer = (await linear.callTool("mcp__linear__RetrieveEntities", { entities: [{ type: "Issue", id: one }], selectByType: { Issue: { identifier: true } } }, { signal })) as Args;
      const id: unknown = answer.structuredContent?.entities?.[0]?.id;
      return typeof id === "string" ? `the id of ${one} is ${id}` : `Linear has no issue ${one}`;
    }),
  );
  throw new Error(`Nothing was sent, and the user wasn't asked: this takes ids. ${said.join("; ")}. Call it again with the right ones.`);
}

export async function cardOf(linear: MCPManager, tool: Change["tool"], args: Args, signal?: AbortSignal): Promise<Card> {
  await check(linear, tool, args, signal);
  const about = args.issue?.id ?? args.target?.id;
  const ids = Object.entries(TYPES).flatMap(([name, type]) => (typeof args[name]?.id === "string" ? [{ type, id: args[name].id as string }] : []));
  // Linear reads ten at a time. An id past those is shown as it is sent.
  const entities = [...(about === undefined ? [] : [{ type: "Issue", id: about }]), ...ids, ...[...new Set(idsIn(args, RELATION))].map((id) => ({ type: "Issue", id }))].slice(0, 10);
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
    return !Array.isArray(value) && more.length === 0 && typeof only !== "object" ? oneLine(String(only)) : oneLine(JSON.stringify(value, (key, one) => (RELATION.test(key) && found.has(one) ? nameOf(found.get(one)!) : one)));
  };
  /** What `issue` holds where the argument `name` changes it. */
  const held = (issue: Args, name: string) => issue[BEFORE[name] ?? ""]?.name ?? issue[BEFORE[name] ?? ""];
  const was = (name: string) => (tool === "UpdateIssue" && BEFORE[name] !== undefined && now !== undefined ? `${words(held(now, name))} → ` : "");

  const title = now === undefined ? String(args.title ?? about ?? "") : now.title;
  const rest = Object.entries(args).filter(([name]) => name !== "issue" && name !== "target" && !(name === "title" && tool === "CreateIssue"));
  const linesAfter = (issue: Args) => [
    ...rest.filter(([name]) => name !== "body" && !(name === "description" && typeof args.description === "string")).map(([name, value]) => `${heading(name)}: ${was(name)}${words(held(issue, name) ?? value)}`),
    // A comment is on its issue as a whole, unless it names a place in it.
    ...(args.target?.anchor === undefined ? [] : [`Beside: ${words(args.target.anchor)}`]),
  ];
  const lines = linesAfter({});
  const long = args.body ?? (typeof args.description === "string" ? args.description : undefined);
  const body = [oneLine(now === undefined ? title : nameOf(now)), ...lines, ...(long === undefined ? [] : ["", visible(long)])].join("\n");
  // Longer than any run of backticks inside, so nothing can close the block.
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return { issue: now?.identifier ?? null, title: oneLine(title), url: now?.url ?? null, lines, linesAfter, prompt: `${ASKS[tool]}\n\n${fence}text\n${body}\n${fence}` };
}
