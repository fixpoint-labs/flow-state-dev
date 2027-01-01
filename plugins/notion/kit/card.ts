/** What the user is shown before a change: everything that is sent, with the page it is about by name. */
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { pageOf, type Args, type Opened } from "./notion";
import type { Change } from "./schema";

export interface Card extends Pick<Change, "title" | "url" | "lines"> {
  readonly prompt: string;
}

/** Invisible characters are written as their code, so nothing hides from whoever approves. */
const visible = (text: string) => text.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
const words = (value: unknown) => visible(value === null || value === undefined || value === "" ? "none" : typeof value === "string" ? value : JSON.stringify(value)).replace(/\n/g, "\\n");
const heading = (name: string) => name[0]!.toUpperCase() + name.slice(1).replaceAll("_", " ");

/** Which page: its title, which another can have too, and its address, which none can. */
const which = (page: Opened) => `${words(page.title)}\n${words(page.url || page.id)}`;

const COMMANDS: Record<string, string> = {
  update_properties: "Its properties",
  update_content: "Part of its text",
  insert_content: "Adds to its text",
  apply_template: "Adds a template's text",
  update_verification: "Whether it is verified",
};

/** Every argument in `args` but those in `known`, one line each. */
const rest = (args: Args, known: readonly string[]) => Object.entries(args).flatMap(([name, value]) => (known.includes(name) ? [] : [`${heading(name)}: ${words(value)}`]));

/** The page whose text a template adds, and that text: whoever planted its id could have written it. */
async function templateOf(notion: MCPManager, id: unknown, signal?: AbortSignal) {
  const page = await pageOf(notion, String(id), signal);
  return { line: `Template: ${words(page.title)}`, text: `The template ${which(page)}\n${page.cut ? "It is too long to show whole here. Open it in Notion first.\n" : ""}\n${visible(page.text) || "(no text)"}` };
}

/** A new page's own part: its name, its properties, and its text whole, a template's too. */
async function newPage(notion: MCPManager, page: Args, signal?: AbortSignal) {
  const { title = "Untitled", ...properties } = (page.properties ?? {}) as Args;
  const template = page.template_id === undefined ? undefined : await templateOf(notion, page.template_id, signal);
  const lines = [...rest(properties, []), ...rest(page, ["properties", "content", "template_id"]), ...(template === undefined ? [] : [template.line])];
  return { title: words(title), lines, texts: [...(page.content === undefined ? [] : [visible(String(page.content))]), ...(template === undefined ? [] : [template.text])] };
}

/** What a new page goes in. @throws For a place that can't be named here: who would see the page isn't known then. */
function insideOf(notion: MCPManager, parent: unknown, signal?: AbortSignal): Promise<Opened> {
  const { type: _type, ...place } = (typeof parent === "object" && parent !== null ? parent : {}) as Args;
  const [[kind, id] = [], ...others] = Object.entries(place);
  if (others.length > 0 || typeof id !== "string" || !["page_id", "database_id", "data_source_id"].includes(kind!)) throw new Error("A new page goes in a page or a database, or is a private draft. Nothing was sent.");
  return pageOf(notion, kind === "data_source_id" ? `collection://${id.replace("collection://", "")}` : id, signal);
}

async function createCard(notion: MCPManager, args: Args, signal?: AbortSignal) {
  const into = args.parent === undefined ? undefined : await insideOf(notion, args.parent, signal);
  const pages = await Promise.all(((args.pages ?? []) as Args[]).map((page) => newPage(notion, page, signal)));
  const others = rest(args, ["pages", "parent", "creation_mode"]);
  const lines = [`In: ${into === undefined ? "only you can see it" : words(into.title)}`, ...others];
  // A database gives the title another name, so it is among the properties there.
  const body = pages.map((page) => [page.title, ...page.lines, ...page.texts.flatMap((text) => ["", text])].join("\n")).join("\n\n———\n\n");
  const title = pages.length === 1 ? pages[0]!.title : `${pages[0]?.title ?? "Nothing"} and ${pages.length - 1} more`;
  return { ask: pages.length === 1 ? "Create this page in Notion?" : `Create these ${pages.length} pages in Notion?`, title, url: null, lines: [...lines, ...(pages.length === 1 ? pages[0]!.lines : [])], body: [into === undefined ? lines[0]! : `In: ${which(into)}`, ...others, "", body].join("\n") };
}

async function updateCard(notion: MCPManager, page: Opened, args: Args, signal?: AbortSignal) {
  const template = args.template_id === undefined ? undefined : await templateOf(notion, args.template_id, signal);
  const was = new Map(page.properties);
  const properties = Object.entries((args.properties ?? {}) as Args).map(([name, value]) => {
    const before = name === "title" ? page.title : was.get(name);
    return `${heading(name)}: ${before === undefined ? "" : `${words(before)} → `}${words(value)}`;
  });
  const lines = [
    args.command === "replace_content" ? "Replaces all of its text, which is lost" : (COMMANDS[args.command as string] ?? words(args.command)),
    ...properties,
    ...rest(args, ["page_id", "command", "properties", "content_updates", "content", "new_str", "template_id"]),
    ...(template === undefined ? [] : [template.line]),
  ];
  const edits = ((args.content_updates ?? []) as Args[]).map((one) => `Replace${one.replace_all_matches === true ? " everywhere" : ""}:\n${visible(String(one.old_str))}\n\nWith:\n${visible(String(one.new_str)) || "(nothing)"}`);
  const texts = [...[args.content, args.new_str].flatMap((text) => (typeof text === "string" ? [visible(text)] : [])), ...(template === undefined ? [] : [template.text])];
  return { ask: "Change this page in Notion?", lines, body: [which(page), ...lines, ...[...edits, ...texts].flatMap((text) => ["", text])].join("\n") };
}

function commentCard(page: Opened, args: Args) {
  const lines = rest(args, ["page_id", "markdown"]);
  return { ask: "Post this comment in Notion?", lines, body: [which(page), ...lines, ...(args.markdown === undefined ? [] : ["", visible(String(args.markdown))])].join("\n") };
}

/** @throws When the page can't be read, or the change would delete pages: nothing is sent then. */
export async function cardOf(notion: MCPManager, tool: Change["tool"], args: Args, signal?: AbortSignal): Promise<Card> {
  if (args.allow_deleting_content === true) throw new Error("Deleting the pages inside a page is left to the user, in Notion. Nothing was sent.");
  const page = tool === "notion-create-pages" ? undefined : await pageOf(notion, String(args.page_id), signal);
  const { ask, lines, body, ...made } = page === undefined ? await createCard(notion, args, signal) : tool === "notion-update-page" ? await updateCard(notion, page, args, signal) : commentCard(page, args);
  // Longer than any run of backticks inside, so nothing can close the block.
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return { title: page?.title ?? "", url: page?.url ?? null, ...made, lines: lines.map((line) => line.slice(0, 200)), prompt: `${ask}\n\n${fence}text\n${body}\n${fence}` };
}
