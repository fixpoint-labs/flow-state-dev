/** What Notion's tools answer, as the screens and the approvals need it. */
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { pageSchema, type Page } from "./schema";

export type Args = Record<string, any>;

const MOST_LISTED = 30;
/** Characters of one page the sheet shows. */
const MOST_TEXT = 40_000;
export const SOURCES = ["recent", "favorites", "private", "shared"] as const;

/** What a result holds: Notion answers JSON, as data or as text. Workstation can put its own words about outside text ahead of it. */
export function dataOf(result: Args): Args {
  if (result.structuredContent !== undefined) return result.structuredContent;
  for (const { text } of (result.content ?? []) as Args[]) {
    const data = json(text);
    if (data !== undefined) return data;
  }
  return {};
}

/** Ask Notion something that changes nothing there. */
async function ask(notion: MCPManager, tool: string, args: Args, signal?: AbortSignal): Promise<Args> {
  const result = (await notion.callTool(`mcp__notion__${tool}`, args, { signal })) as Args;
  const data = dataOf(result);
  if (result.isError === true) throw new Error(data.code === "object_not_found" ? "Notion doesn't have this page any more, or you can't open it there." : `Notion refused this${typeof data.message === "string" ? `: ${data.message.slice(0, 300)}` : "."}`);
  return data;
}

/** The id at the end of a page's address. */
const idOf = (url: unknown) => /([0-9a-f]{32})(?:[?#].*)?$/.exec(String(url).replaceAll("-", ""))?.[1];
const emoji = (icon: unknown) => (typeof icon === "string" && icon.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(icon) ? icon : null);

export async function listOf(notion: MCPManager, source: (typeof SOURCES)[number], signal?: AbortSignal): Promise<{ pages: Page[]; more: boolean }> {
  const { results = [], nextCursor } = await ask(notion, "notion-list-pages", { source, limit: MOST_LISTED }, signal);
  const pages = (results as Args[]).flatMap((one) => {
    const page = pageSchema.safeParse({ id: idOf(one.url), title: one.title || "Untitled", icon: emoji(one.icon), database: one.type === "database" });
    return page.success ? [page.data] : [];
  });
  return { pages, more: nextCursor !== undefined };
}

const between = (text: string, from: string, to: string) => {
  const start = text.indexOf(from);
  const end = text.lastIndexOf(to);
  return start < 0 || end < start ? undefined : text.slice(start + from.length, end).trim();
};
const json = (text: unknown): Args | undefined => {
  try {
    const data = JSON.parse(String(text));
    return typeof data === "object" && data !== null ? data : undefined;
  } catch {
    return undefined;
  }
};

export interface Opened extends Page {
  readonly url: string;
  /** The page it is in, by name. */
  readonly path: string | null;
  readonly edited: string | null;
  /** Its properties, when it is a row of a database. */
  readonly properties: readonly (readonly [string, string])[];
  /** Its text, as Notion writes Markdown. */
  readonly text: string;
  readonly cut: boolean;
  /** A database's first rows. */
  readonly rows: readonly { readonly title: string; readonly url: string; readonly values: readonly string[] }[];
  readonly moreRows: boolean;
}

/** A property's value in words, or undefined for one that holds nothing. */
const wordsOf = (value: unknown): string | undefined => (value === null || value === undefined || value === "" ? undefined : typeof value === "object" ? JSON.stringify(value) : value === "__YES__" ? "Yes" : value === "__NO__" ? "No" : String(value));

/** The first rows of the database `text` describes, each with what says most about it. */
async function rowsOf(notion: MCPManager, text: string, signal?: AbortSignal): Promise<Pick<Opened, "rows" | "moreRows">> {
  const source = /<data-source url="(collection:\/\/[^"]+)"/.exec(text)?.[1];
  const schema = json(/<data-source-state>\s*([\s\S]*?)\s*<\/data-source-state>/.exec(text)?.[1])?.schema as Record<string, Args> | undefined;
  const title = Object.keys(schema ?? {}).find((name) => schema![name]!.type === "title");
  if (source === undefined || title === undefined) return { rows: [], moreRows: false };
  const shown = ["status", "select"].flatMap((type) => Object.keys(schema!).filter((name) => schema![name]!.type === type)).slice(0, 2);
  const { results = [], has_more } = await ask(notion, "notion-query-data-sources", { data: { mode: "rows", data_source_url: source, limit: MOST_LISTED, filter_properties: [title, ...shown] } }, signal);
  return { rows: (results as Args[]).map((row) => ({ title: wordsOf(row[title]) ?? "Untitled", url: String(row.url), values: shown.flatMap((name) => wordsOf(row[name]) ?? []) })), moreRows: has_more === true };
}

/** One page or database, as it is in Notion now. */
export async function pageOf(notion: MCPManager, id: string, signal?: AbortSignal): Promise<Opened> {
  const found = await ask(notion, "notion-fetch", { id }, signal);
  const whole = String(found.text ?? "");
  const database = found.metadata?.type === "database";
  const text = database ? "" : (between(whole, "<content>", "</content>") ?? "");
  const title = found.title || "Untitled";
  // The title is a property too. What Notion keeps by itself has no place beside what people fill in.
  const properties = database ? [] : Object.entries(json(/<properties>\s*([\s\S]*?)\s*<\/properties>/.exec(whole)?.[1]) ?? {}).filter(([name, value]) => value !== title && name !== "url" && !name.endsWith(":is_datetime"));
  return {
    id: idOf(found.url) ?? id,
    title,
    icon: emoji(found.icon?.emoji ?? found.icon),
    database,
    url: String(found.url ?? ""),
    path: found.path || null,
    edited: found.page_last_edited_at ?? null,
    properties: properties.flatMap(([name, value]) => (wordsOf(value) === undefined ? [] : [[name.replace(/^date:(.*):start$/, "$1").replace(/^date:(.*):end$/, "$1, until").replace(/^userDefined:/, ""), wordsOf(value)!] as const])),
    text: text.slice(0, MOST_TEXT),
    cut: found.truncated === true || text.length > MOST_TEXT,
    ...(database ? await rowsOf(notion, whole, signal) : { rows: [], moreRows: false }),
  };
}
