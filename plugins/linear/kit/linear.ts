/** What the plugin asks Linear, and the short form its answers take before a teammate reads them. */
import { LinearProblem, type Connection } from "./connection";
import { oneLine, visible } from "./schema";

type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : []);
const words = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const named = (value: unknown): string | null => (typeof value === "object" && value !== null ? words((value as Row).name) : null);
const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n[Cut here: ${text.length - most} more characters are in Linear.]` : text);

export interface Issue {
  issue: string;
  title: string;
  status: string | null;
  priority: string | null;
  assignee: string | null;
  project: string | null;
  updated: string | null;
}
const issueOf = (row: Row): Issue => ({
  issue: String(row.identifier ?? row.id),
  title: oneLine(String(row.title ?? "")),
  status: words(row.status),
  priority: words(row.priority),
  assignee: named(row.assignee),
  project: named(row.project),
  updated: words(row.updatedAt),
});

const DETAILS = Object.fromEntries(
  ["identifier", "title", "status", "statusType", "priority", "assignee", "creator", "team", "project", "labels", "dueDate", "parentIssue", "url", "updatedAt", "description"].map((name) => [name, true]),
);

/** One issue's stored fields, by its identifier or Linear address. */
export async function issueRow(linear: Connection, issue: string, signal?: AbortSignal): Promise<Row> {
  const answer = await linear.read("RetrieveEntities", { entities: [{ type: "Issue", id: issue }], selectByType: { Issue: DETAILS } }, signal);
  const [row] = rows(answer.entities);
  if (row === undefined || typeof row.id !== "string") throw new LinearProblem(`Linear has no issue ${JSON.stringify(issue)} that this key can see.`, "refused");
  return row;
}

export async function me(linear: Connection, signal?: AbortSignal): Promise<{ id: string; name: string }> {
  const user = (await linear.read("GetCurrentUser", {}, signal)).user as Row | undefined;
  if (typeof user?.id !== "string") throw new LinearProblem("Linear didn't say whose key this is.", "refused");
  return { id: user.id, name: oneLine(String(user.name ?? "")) };
}

/** The person `name` means, or a refusal that lists who it could be. */
export async function person(linear: Connection, name: string, signal?: AbortSignal): Promise<{ id: string; name: string }> {
  if (name === "me") return me(linear, signal);
  const found = rows((await linear.read("ListUsers", { query: name, limit: 10 }, signal)).users).map((row) => ({ id: String(row.id), name: oneLine(String(row.name ?? "")) }));
  const exact = found.filter((one) => one.name.toLowerCase() === name.trim().toLowerCase());
  const [one, ...others] = exact.length > 0 ? exact : found;
  if (one === undefined) throw new LinearProblem(`Nobody in Linear is called ${JSON.stringify(name)}.`, "refused");
  if (others.length > 0) throw new LinearProblem(`${JSON.stringify(name)} could be any of these: ${found.map((each) => each.name).join(", ")}. Give one full name.`, "refused");
  return one;
}

export interface Find {
  text?: string | undefined;
  mine?: boolean | undefined;
  team?: string | undefined;
  finished?: boolean | undefined;
}

export async function findIssues(linear: Connection, input: Find, signal?: AbortSignal): Promise<{ issues: Issue[]; more: boolean }> {
  if (input.text !== undefined && input.text.trim() !== "") {
    if (input.mine === true || input.team !== undefined) throw new LinearProblem("Linear searches words across every team. Search by `text` alone, or list with `mine` and `team` and no `text`.", "refused");
    const found = rows((await linear.read("SearchEntities", { queries: [oneLine(input.text).slice(0, 200)], entityType: "Issue" }, signal)).results);
    return { issues: found.slice(0, 25).map(issueOf), more: found.length > 25 };
  }
  const filter: Row = input.finished === true ? {} : { statusType: { $not: ["completed", "canceled", "duplicate"] } };
  if (input.team !== undefined) {
    const [team] = rows((await linear.read("RetrieveEntities", { entities: [{ type: "Team", id: input.team }] }, signal)).entities);
    if (typeof team?.id !== "string") throw new LinearProblem(`Linear has no team ${JSON.stringify(input.team)} that this key can see. A team's key is the start of its issues: ENG in ENG-12.`, "refused");
    filter.team = { $is: team.id };
  }
  const view = input.mine === true ? { type: "User", userId: (await me(linear, signal)).id, facet: "assigned" } : { type: "All" };
  const answer = await linear.read("ListIssues", { view, ...(Object.keys(filter).length === 0 ? {} : { filter }), orderBy: "updatedAt", limit: 25 }, signal);
  return { issues: rows(answer.issues).map(issueOf), more: (answer.page as Row | undefined)?.hasMore === true };
}

export interface IssueInFull extends Issue {
  team: string | null;
  creator: string | null;
  labels: string[];
  due: string | null;
  parent: string | null;
  url: string | null;
  description: string;
  comments: { by: string; at: string; text: string }[];
  moreComments: boolean;
}

export async function readIssue(linear: Connection, issue: string, signal?: AbortSignal): Promise<IssueInFull> {
  const row = await issueRow(linear, issue, signal);
  const activity = await linear.read("QueryIssueActivity", { issues: [{ id: row.id }], include: ["comments"], limit: 20 }, signal);
  return {
    ...issueOf(row),
    team: named(row.team),
    creator: named(row.creator),
    labels: rows(row.labels).map((label) => named(label) ?? "").filter(Boolean),
    due: words(row.dueDate),
    parent: words((row.parentIssue as Row | null | undefined)?.identifier),
    url: words(row.url),
    description: cut(visible(String(row.description ?? "")), 20_000),
    comments: rows(activity.timeline).map((entry) => ({
      by: /label="([^"]*)"/.exec(String(entry.actor))?.[1] ?? String(entry.actor ?? ""),
      at: String(entry.at ?? ""),
      text: cut(visible(String(entry.description ?? "")), 4_000),
    })),
    moreComments: (activity.pagination as Row | undefined)?.hasMore === true,
  };
}
