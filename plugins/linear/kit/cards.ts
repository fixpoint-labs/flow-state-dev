/** What the cards show. Each is read from Linear here, never written by the model. */
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { z } from "zod";
import type { Args } from "./card";

export const GROUPS = ["status", "priority", "assignee", "project", "cycle", "label", "due", "none"] as const;
/** What the model adds to Linear's own arguments to have a list drawn. */
export const listCardSchema = z.object({
  title: z.string(),
  groupBy: z.enum(GROUPS).catch("status"),
  layout: z.enum(["list", "board"]).catch("list"),
  first: z.number().int().positive().optional().catch(undefined),
  groups: z.array(z.object({ title: z.string(), issues: z.array(z.string()) })).optional().catch(undefined),
});
/** Linear's own arguments that say which issues a list holds, kept so the card can ask again. */
export const querySchema = z.object({
  view: z.record(z.string(), z.unknown()),
  filter: z.unknown().optional(),
  orderBy: z.unknown().optional(),
  orderDirection: z.unknown().optional(),
  archiveMode: z.unknown().optional(),
});
export type Query = z.infer<typeof querySchema>;

/** One issue in a list. */
export interface Row {
  id: string;
  title: string;
  url: string | null;
  status: string;
  type: string;
  priority: string;
  assignee: string | null;
  due: string | null;
  project: string | null;
  cycle: string | null;
  labels: string[];
  updated: string | null;
}

const PAGE = 50;
/** The most a list card holds, and the most a project or cycle is counted over. */
export const MOST_LISTED = 300;
const MOST_COUNTED = 1_000;
/** Longer text than this is cut, and the card says so and links to Linear. */
const MOST_TEXT = 6_000;
const DAY = 86_400_000;
/** A started issue nobody touched for this long is worth a look. */
const QUIET_DAYS = 14;

const ROW = { identifier: true, title: true, url: true, status: true, statusType: true, priority: true, assignee: true, dueDate: true, project: true, cycle: true, labels: true, updatedAt: true };

const nameOf = (value: unknown): string | null => (typeof value === "string" ? value : ((value as Args | null | undefined)?.name ?? null));
const rowOf = (issue: Args): Row => ({
  id: issue.identifier ?? issue.id,
  title: String(issue.title ?? "").slice(0, 300),
  url: issue.url ?? null,
  status: nameOf(issue.status) ?? "",
  type: issue.statusType ?? "",
  priority: nameOf(issue.priority) ?? "No priority",
  assignee: nameOf(issue.assignee),
  due: issue.dueDate ?? null,
  project: nameOf(issue.project),
  cycle: nameOf(issue.cycle),
  labels: ((issue.labels ?? []) as Args[]).flatMap((label) => nameOf(label) ?? []),
  updated: issue.updatedAt ?? null,
});
const isDone = (row: Row) => row.type === "completed";
const isDropped = (row: Row) => row.type === "canceled" || row.type === "duplicate";
/** Linear writes a person or an issue in its history as `<user id="…" label="Kim" />`. */
const plain = (text: unknown) => String(text ?? "").replace(/<\w+\s[^<>]*?label="([^"]*)"[^<>]*\/>/g, "$1");

async function ask(linear: MCPManager, tool: string, args: Args, signal?: AbortSignal): Promise<Args> {
  const answer = (await linear.callTool(`mcp__linear__${tool}`, args, { signal })) as Args;
  if (answer.isError === true || answer.structuredContent === undefined) throw new Error(answer.content?.[0]?.text ?? "Linear didn't answer.");
  return answer.structuredContent;
}

/** Every issue `query` finds, up to `most`. `more` when Linear has others beyond them. */
export async function listOf(linear: MCPManager, query: Query, signal?: AbortSignal, most = MOST_LISTED) {
  const page = (skip: number) => ask(linear, "ListIssues", { ...query, skip, limit: Math.min(PAGE, most - skip), select: ROW }, signal);
  const pages = [await page(0)];
  // A page says only whether another follows, so the rest are asked for five at a time.
  while (pages.at(-1)!.page?.hasMore === true && pages.length * PAGE < most) {
    const skips = Array.from({ length: 5 }, (_, i) => (pages.length + i) * PAGE).filter((skip) => skip < most);
    pages.push(...(await Promise.all(skips.map(page))));
  }
  // An issue that moved between two pages is in both.
  const found = new Map(pages.flatMap((one) => ((one.issues ?? []) as Args[]).map((issue) => [issue.identifier, rowOf(issue)] as const)));
  return { issues: [...found.values()], more: pages.at(-1)!.page?.hasMore === true, at: Date.now() };
}

/** Linear takes no more entities in one call. */
const MOST_ENTITIES = 10;

/** The issues by these numbers, in this order; null for one Linear no longer has. */
export async function issuesOf(linear: MCPManager, ids: readonly string[], signal?: AbortSignal) {
  const some = async (few: readonly string[]) => ((await ask(linear, "RetrieveEntities", { entities: few.map((id) => ({ type: "Issue", id })), selectByType: { Issue: ROW } }, signal)).entities as Args[]).map(rowOf);
  const tens = Array.from({ length: Math.ceil(ids.length / MOST_ENTITIES) }, (_, i) => ids.slice(i * MOST_ENTITIES, (i + 1) * MOST_ENTITIES));
  const found = new Map((await Promise.all(tens.map(some))).flat().map((row) => [row.id, row]));
  // An issue moved to another team answers under its new number, so one not found is asked for by itself.
  const issues = await Promise.all(ids.map(async (id) => ({ id, issue: found.get(id) ?? (await some([id]))[0] ?? null })));
  return { issues, at: Date.now() };
}

const RELATION: Record<string, readonly [outbound: string, inbound: string]> = { blocks: ["Blocks", "Blocked by"], duplicate: ["Duplicate of", "Duplicated by"] };

/** One issue, with what its card shows; undefined when Linear has none by that id. */
export async function issueOf(linear: MCPManager, id: string, signal?: AbortSignal) {
  const select = {
    ...ROW,
    description: true,
    estimate: true,
    parentIssue: true,
    createdAt: true,
    subIssues: { select: ROW, limit: PAGE },
    relations: true,
    pullRequests: true,
  };
  const { entities } = await ask(linear, "RetrieveEntities", { entities: [{ type: "Issue", id }], selectByType: { Issue: select } }, signal);
  const issue = (entities as Args[])[0];
  if (issue === undefined) return undefined;
  const history = await ask(linear, "QueryIssueActivity", { issues: [{ id }], limit: 10 }, signal);
  const description = String(issue.description ?? "");
  return {
    ...rowOf(issue),
    description: description.slice(0, MOST_TEXT),
    cut: description.length > MOST_TEXT,
    estimate: typeof issue.estimate === "number" ? issue.estimate : null,
    parent: issue.parentIssue ? { id: String(issue.parentIssue.identifier), title: String(issue.parentIssue.title) } : null,
    created: (issue.createdAt ?? null) as string | null,
    subs: ((issue.subIssues?.items ?? []) as Args[]).map(rowOf),
    moreSubs: issue.subIssues?.page?.hasMore === true,
    relations: ((issue.relations ?? []) as Args[]).map((one) => ({
      kind: RELATION[one.relationType]?.[one.direction === "inbound" ? 1 : 0] ?? "Related to",
      id: String(one.issue?.identifier),
      title: String(one.issue?.title),
    })),
    pulls: ((issue.pullRequests ?? []) as Args[]).map((one) => ({ number: Number(one.number), title: String(one.title), url: String(one.url), status: String(one.status) })),
    history: entriesOf(history),
    at: Date.now(),
  };
}

/** What happened, newest first. Asked about several issues, Linear answers one timeline each. */
export function entriesOf(answer: Args) {
  const each = (answer.results ?? [answer]) as Args[];
  return each
    .flatMap((one) => ((one.timeline ?? []) as Args[]).map((entry) => ({ issue: String(one.issue?.identifier ?? ""), at: String(entry.at), type: String(entry.type), actor: plain(entry.actor), text: plain(entry.description).slice(0, 600) })))
    .sort((a, b) => b.at.localeCompare(a.at));
}

const HOLDER = {
  Project: { view: (id: string) => ({ type: "Project", projectId: id }), select: { name: true, url: true, status: true, health: true, lead: true, startDate: true, targetDate: true, milestones: { select: { name: true, targetDate: true, progressRatio: true } }, latestUpdate: { select: { body: true, createdAt: true, author: true } } } },
  Cycle: { view: (id: string) => ({ type: "Cycle", cycleId: id }), select: { name: true, url: true, startsAt: true, endsAt: true } },
  ProjectMilestone: { view: (id: string) => ({ type: "ProjectMilestone", projectMilestoneId: id }), select: { name: true, url: true, targetDate: true } },
};
export type Holder = keyof typeof HOLDER;
export const isHolder = (type: unknown): type is Holder => typeof type === "string" && Object.hasOwn(HOLDER, type);

const tally = <T extends string>(keys: readonly T[]) => [...keys.reduce((all, key) => all.set(key, (all.get(key) ?? 0) + 1), new Map<T, number>())];

/** How a project, a cycle or a milestone stands, counted over its issues. */
export async function progressOf(linear: MCPManager, type: Holder, id: string, signal?: AbortSignal) {
  const { entities } = await ask(linear, "RetrieveEntities", { entities: [{ type, id }], selectByType: { [type]: HOLDER[type].select } }, signal);
  const entity = (entities as Args[])[0];
  if (entity === undefined) return undefined;
  const { issues, more, at } = await listOf(linear, { view: HOLDER[type].view(entity.id) }, signal, MOST_COUNTED);
  const counted = issues.filter((row) => !isDropped(row));
  const open = counted.filter((row) => !isDone(row));
  const today = new Date(at).toISOString().slice(0, 10);
  const why = (row: Row) =>
    row.due !== null && row.due < today
      ? "Overdue"
      : row.priority === "Urgent" && row.type !== "started"
        ? "Urgent, not started"
        : row.type === "started" && row.updated !== null && at - Date.parse(row.updated) > QUIET_DAYS * DAY
          ? `Quiet for ${Math.floor((at - Date.parse(row.updated)) / DAY)} days`
          : undefined;
  const looks = open.flatMap((row) => (why(row) === undefined ? [] : [{ ...row, why: why(row)! }]));
  return {
    type,
    id: String(entity.id),
    name: String(entity.name),
    url: (entity.url ?? null) as string | null,
    status: nameOf(entity.status),
    health: nameOf(entity.health),
    lead: nameOf(entity.lead),
    start: (entity.startDate ?? entity.startsAt ?? null) as string | null,
    end: (entity.targetDate ?? entity.endsAt ?? null) as string | null,
    update: entity.latestUpdate ? { text: String(entity.latestUpdate.body ?? "").slice(0, MOST_TEXT), by: nameOf(entity.latestUpdate.author), at: (entity.latestUpdate.createdAt ?? null) as string | null } : null,
    milestones: ((entity.milestones ?? []) as Args[]).map((one) => ({ name: String(one.name), due: (one.targetDate ?? null) as string | null, done: Number(one.progressRatio ?? 0) })),
    done: counted.length - open.length,
    total: counted.length,
    dropped: issues.length - counted.length,
    statuses: tally(issues.map((row) => row.status)).map(([status, count]) => ({ status, type: issues.find((row) => row.status === status)!.type, count })),
    people: tally(open.map((row) => row.assignee ?? "")).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    looks: looks.slice(0, 20),
    moreLooks: Math.max(0, looks.length - 20),
    more,
    at,
  };
}

/** A list in words, for the model: how many, then a line each. */
export function wordsOfList({ issues, more }: { issues: readonly Row[]; more: boolean }): string {
  const counts = (pick: (row: Row) => string) => tally(issues.map(pick)).map(([name, count]) => `${name} ${count}`).join(", ");
  const lines = issues.slice(0, 100).map((row) => [row.id, row.title, row.status, row.priority, row.assignee ?? "nobody", ...(row.due === null ? [] : [`due ${row.due}`])].join(" | "));
  return [
    `${issues.length}${more ? ", and more in Linear that weren't read" : ""}.`,
    ...(issues.length === 0 ? [] : [`By status: ${counts((row) => row.status)}.`, `By priority: ${counts((row) => row.priority)}.`, "", ...lines]),
    ...(issues.length > 100 ? [`(${issues.length - 100} more are on the card.)`] : []),
  ].join("\n");
}
