// ../../plugins/notion/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/notion/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/notion/kit/schema.ts
import { z } from "zod";
var CHANGES = ["notion-create-pages", "notion-update-page", "notion-create-comment"];
var changeSchema = z.object({
  id: z.string(),
  tool: z.enum(CHANGES),
  /** The page's title. */
  title: z.string(),
  url: z.string().nullable().default(null),
  /** What changed, one line each: `Status: Draft → Done`. */
  lines: z.array(z.string()).default([]),
  /** The teammate that asked, by id. */
  by: z.string().nullable().default(null),
  at: z.number(),
  /** False when it was made without asking, as the user had set. */
  approved: z.boolean().default(true),
  /** `unsure` from just before the call until Notion answers: a call that never answers may still have worked. */
  outcome: z.enum(["done", "refused", "unsure"])
});
var pageSchema = z.object({
  /** Notion's id, as it stands in the page's address. */
  id: z.string().regex(/^[0-9a-f]{32}$/),
  title: z.string().max(2e3),
  /** An emoji. Notion's other icons are pictures, which would have to be fetched. */
  icon: z.string().max(16).nullable(),
  database: z.boolean()
});
var stateSchema = z.object({
  changes: z.array(changeSchema).default([]),
  pins: z.array(pageSchema).default([])
});
var EMPTY = { changes: [], pins: [] };
var MOST_CHANGES = 200;
var MOST_PINS = 50;

// ../../plugins/notion/kit/notion.ts
var MOST_LISTED = 30;
var MOST_TEXT = 4e4;
var SOURCES = ["recent", "favorites", "private", "shared"];
function dataOf(result) {
  if (result.structuredContent !== void 0) return result.structuredContent;
  for (const { text } of result.content ?? []) {
    const data = json(text);
    if (data !== void 0) return data;
  }
  return {};
}
async function ask(notion, tool, args, signal) {
  const result = await notion.callTool(`mcp__notion__${tool}`, args, { signal });
  const data = dataOf(result);
  if (result.isError === true) throw new Error(data.code === "object_not_found" ? "Notion doesn't have this page any more, or you can't open it there." : `Notion refused this${typeof data.message === "string" ? `: ${data.message.slice(0, 300)}` : "."}`);
  return data;
}
var idOf = (url) => /([0-9a-f]{32})(?:[?#].*)?$/.exec(String(url).replaceAll("-", ""))?.[1];
var emoji = (icon) => typeof icon === "string" && icon.length <= 16 && new RegExp("\\p{Extended_Pictographic}|\\p{Regional_Indicator}", "u").test(icon) ? icon : null;
async function listOf(notion, source, signal) {
  const { results = [], nextCursor } = await ask(notion, "notion-list-pages", { source, limit: MOST_LISTED }, signal);
  const pages = results.flatMap((one) => {
    const page = pageSchema.safeParse({ id: idOf(one.url), title: one.title || "Untitled", icon: emoji(one.icon), database: one.type === "database" });
    return page.success ? [page.data] : [];
  });
  return { pages, more: nextCursor !== void 0 };
}
var between = (text, from, to) => {
  const start = text.indexOf(from);
  const end = text.lastIndexOf(to);
  return start < 0 || end < start ? void 0 : text.slice(start + from.length, end).trim();
};
var json = (text) => {
  try {
    const data = JSON.parse(String(text));
    return typeof data === "object" && data !== null ? data : void 0;
  } catch {
    return void 0;
  }
};
var wordsOf = (value) => value === null || value === void 0 || value === "" ? void 0 : typeof value === "object" ? JSON.stringify(value) : value === "__YES__" ? "Yes" : value === "__NO__" ? "No" : String(value);
async function rowsOf(notion, text, signal) {
  const source = /<data-source url="(collection:\/\/[^"]+)"/.exec(text)?.[1];
  const schema = json(/<data-source-state>\s*([\s\S]*?)\s*<\/data-source-state>/.exec(text)?.[1])?.schema;
  const title = Object.keys(schema ?? {}).find((name) => schema[name].type === "title");
  if (source === void 0 || title === void 0) return { rows: [], moreRows: false };
  const shown = ["status", "select"].flatMap((type) => Object.keys(schema).filter((name) => schema[name].type === type)).slice(0, 2);
  const { results = [], has_more } = await ask(notion, "notion-query-data-sources", { data: { mode: "rows", data_source_url: source, limit: MOST_LISTED, filter_properties: [title, ...shown] } }, signal);
  return { rows: results.map((row) => ({ title: wordsOf(row[title]) ?? "Untitled", url: String(row.url), values: shown.flatMap((name) => wordsOf(row[name]) ?? []) })), moreRows: has_more === true };
}
async function pageOf(notion, id, signal) {
  const found = await ask(notion, "notion-fetch", { id }, signal);
  const whole = String(found.text ?? "");
  const database = found.metadata?.type === "database";
  const text = database ? "" : between(whole, "<content>", "</content>") ?? "";
  const title = found.title || "Untitled";
  const properties = database ? [] : Object.entries(json(/<properties>\s*([\s\S]*?)\s*<\/properties>/.exec(whole)?.[1]) ?? {}).filter(([name, value]) => value !== title && name !== "url" && !name.endsWith(":is_datetime"));
  return {
    id: idOf(found.url) ?? id,
    title,
    icon: emoji(found.icon?.emoji ?? found.icon),
    database,
    url: String(found.url ?? ""),
    path: found.path || null,
    edited: found.page_last_edited_at ?? null,
    properties: properties.flatMap(([name, value]) => wordsOf(value) === void 0 ? [] : [[name.replace(/^date:(.*):start$/, "$1").replace(/^date:(.*):end$/, "$1, until").replace(/^userDefined:/, ""), wordsOf(value)]]),
    text: text.slice(0, MOST_TEXT),
    cut: found.truncated === true || text.length > MOST_TEXT,
    ...database ? await rowsOf(notion, whole, signal) : { rows: [], moreRows: false }
  };
}

// ../../plugins/notion/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
var resources = {
  notion: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: EMPTY })
};
var refOf = (ctx) => ctx.resources.notion;
var parse = (raw) => {
  const read2 = stateSchema.safeParse(raw);
  return read2.success ? read2.data : EMPTY;
};
var read = (ctx) => parse(refOf(ctx).state);
async function change(ctx, next) {
  return await retryOnConflict(() => updateStateWith(refOf(ctx), (raw) => next(parse(raw))));
}

// ../../plugins/notion/kit/flow.ts
function createFlow({ serverOf, connect, look, resources: resources2 }) {
  const list = handler({
    name: "list",
    inputSchema: z2.object({ source: z2.enum(SOURCES) }),
    resources: resources2,
    execute: async ({ source }, ctx) => {
      const problem = await connect(ctx);
      if (problem !== void 0) throw new Error(problem);
      return listOf(serverOf(ctx), source, ctx.signal);
    }
  });
  const page = handler({
    name: "page",
    inputSchema: z2.object({ id: pageSchema.shape.id }),
    resources: resources2,
    execute: async ({ id }, ctx) => {
      const problem = await connect(ctx);
      if (problem !== void 0) throw new Error(problem);
      const found = await pageOf(serverOf(ctx), id, ctx.signal);
      const { title, icon, database } = found;
      if (read(ctx).pins.some((one) => one.id === id && (one.title !== title || one.icon !== icon))) await change(ctx, (now) => ({ state: { ...now, pins: now.pins.map((one) => one.id === id ? { id, title, icon, database } : one) }, result: void 0 }));
      return found;
    }
  });
  const pin = handler({
    name: "pin",
    inputSchema: pageSchema.extend({ on: z2.boolean() }),
    resources: resources2,
    execute: ({ on, ...page2 }, ctx) => change(ctx, (now) => {
      const others = now.pins.filter((one) => one.id !== page2.id);
      if (on && others.length >= MOST_PINS) throw new Error(`${MOST_PINS} pages are pinned already. Unpin one first.`);
      return { state: { ...now, pins: on ? [page2, ...others] : others }, result: { pinned: on } };
    })
  });
  const show = defineView({
    scope: "user",
    description: "Whether the user is signed in to Notion, the changes made there, and the pages the user pinned.",
    block: handler({
      name: "show",
      inputSchema: z2.object({}),
      outputSchema: stateSchema.extend({ signedIn: z2.boolean() }),
      resources: resources2,
      execute: (_input, ctx) => ({ ...read(ctx), signedIn: look(ctx).status !== "signed-out" })
    })
  });
  return defineFlow({
    kind: "notion",
    actions: { list: { inputSchema: list.inputSchema, block: list }, page: { inputSchema: page.inputSchema, block: page }, pin: { inputSchema: pin.inputSchema, block: pin } },
    views: { show }
  })({ id: "notion" });
}

// ../../plugins/notion/kit/tools.ts
import { defineConnector } from "@flow-state-dev/tools/connectors";

// ../../plugins/notion/kit/card.ts
var visible = (text) => text.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);
var words = (value) => visible(value === null || value === void 0 || value === "" ? "none" : typeof value === "string" ? value : JSON.stringify(value)).replace(/\n/g, "\\n");
var heading = (name) => name[0].toUpperCase() + name.slice(1).replaceAll("_", " ");
var which = (page) => `${words(page.title)}
${words(page.url || page.id)}`;
var COMMANDS = {
  update_properties: "Its properties",
  update_content: "Part of its text",
  insert_content: "Adds to its text",
  apply_template: "Adds a template's text",
  update_verification: "Whether it is verified"
};
var rest = (args, known) => Object.entries(args).flatMap(([name, value]) => known.includes(name) ? [] : [`${heading(name)}: ${words(value)}`]);
async function templateOf(notion, id, signal) {
  const page = await pageOf(notion, String(id), signal);
  return { line: `Template: ${words(page.title)}`, text: `The template ${which(page)}
${page.cut ? "It is too long to show whole here. Open it in Notion first.\n" : ""}
${visible(page.text) || "(no text)"}` };
}
async function newPage(notion, page, signal) {
  const { title = "Untitled", ...properties } = page.properties ?? {};
  const template = page.template_id === void 0 ? void 0 : await templateOf(notion, page.template_id, signal);
  const lines = [...rest(properties, []), ...rest(page, ["properties", "content", "template_id"]), ...template === void 0 ? [] : [template.line]];
  return { title: words(title), lines, texts: [...page.content === void 0 ? [] : [visible(String(page.content))], ...template === void 0 ? [] : [template.text]] };
}
function insideOf(notion, parent, signal) {
  const { type: _type, ...place } = typeof parent === "object" && parent !== null ? parent : {};
  const [[kind, id] = [], ...others] = Object.entries(place);
  if (others.length > 0 || typeof id !== "string" || !["page_id", "database_id", "data_source_id"].includes(kind)) throw new Error("A new page goes in a page or a database, or is a private draft. Nothing was sent.");
  return pageOf(notion, kind === "data_source_id" ? `collection://${id.replace("collection://", "")}` : id, signal);
}
async function createCard(notion, args, signal) {
  const into = args.parent === void 0 ? void 0 : await insideOf(notion, args.parent, signal);
  const pages = await Promise.all((args.pages ?? []).map((page) => newPage(notion, page, signal)));
  const others = rest(args, ["pages", "parent", "creation_mode"]);
  const lines = [`In: ${into === void 0 ? "only you can see it" : words(into.title)}`, ...others];
  const body = pages.map((page) => [page.title, ...page.lines, ...page.texts.flatMap((text) => ["", text])].join("\n")).join("\n\n\u2014\u2014\u2014\n\n");
  const title = pages.length === 1 ? pages[0].title : `${pages[0]?.title ?? "Nothing"} and ${pages.length - 1} more`;
  return { ask: pages.length === 1 ? "Create this page in Notion?" : `Create these ${pages.length} pages in Notion?`, title, url: null, lines: [...lines, ...pages.length === 1 ? pages[0].lines : []], body: [into === void 0 ? lines[0] : `In: ${which(into)}`, ...others, "", body].join("\n") };
}
async function updateCard(notion, page, args, signal) {
  const template = args.template_id === void 0 ? void 0 : await templateOf(notion, args.template_id, signal);
  const was = new Map(page.properties);
  const properties = Object.entries(args.properties ?? {}).map(([name, value]) => {
    const before = name === "title" ? page.title : was.get(name);
    return `${heading(name)}: ${before === void 0 ? "" : `${words(before)} \u2192 `}${words(value)}`;
  });
  const lines = [
    args.command === "replace_content" ? "Replaces all of its text, which is lost" : COMMANDS[args.command] ?? words(args.command),
    ...properties,
    ...rest(args, ["page_id", "command", "properties", "content_updates", "content", "new_str", "template_id"]),
    ...template === void 0 ? [] : [template.line]
  ];
  const edits = (args.content_updates ?? []).map((one) => `Replace${one.replace_all_matches === true ? " everywhere" : ""}:
${visible(String(one.old_str))}

With:
${visible(String(one.new_str)) || "(nothing)"}`);
  const texts = [...[args.content, args.new_str].flatMap((text) => typeof text === "string" ? [visible(text)] : []), ...template === void 0 ? [] : [template.text]];
  return { ask: "Change this page in Notion?", lines, body: [which(page), ...lines, ...[...edits, ...texts].flatMap((text) => ["", text])].join("\n") };
}
function commentCard(page, args) {
  const lines = rest(args, ["page_id", "markdown"]);
  return { ask: "Post this comment in Notion?", lines, body: [which(page), ...lines, ...args.markdown === void 0 ? [] : ["", visible(String(args.markdown))]].join("\n") };
}
async function cardOf(notion, tool, args, signal) {
  if (args.allow_deleting_content === true) throw new Error("Deleting the pages inside a page is left to the user, in Notion. Nothing was sent.");
  const page = tool === "notion-create-pages" ? void 0 : await pageOf(notion, String(args.page_id), signal);
  const { ask: ask2, lines, body, ...made2 } = page === void 0 ? await createCard(notion, args, signal) : tool === "notion-update-page" ? await updateCard(notion, page, args, signal) : commentCard(page, args);
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return { title: page?.title ?? "", url: page?.url ?? null, ...made2, lines: lines.map((line) => line.slice(0, 200)), prompt: `${ask2}

${fence}text
${body}
${fence}` };
}

// ../../plugins/notion/kit/tools.ts
var READS = ["notion-search", "notion-fetch", "notion-list-pages", "notion-query-data-sources", "notion-get-comments", "notion-get-users", "notion-get-async-task"];
var changes = (notion, name) => ({
  // Done at once, so that what came of it is known, and never with what deletes the pages inside a page.
  inputSchema: (own) => {
    const { allow_async: _async, allow_deleting_content: _deleting, ...properties } = own.properties ?? {};
    return { ...own, properties };
  },
  prompt: async (args, ctx) => (await cardOf(notion(ctx), name, args, ctx.signal)).prompt,
  run: async ({ allow_async: _async, ...args }, { ctx, id, approved, send }) => {
    const { prompt: _prompt, ...card } = await cardOf(notion(ctx), name, args, ctx.signal);
    const by = ctx.session?.state?.workerId;
    const entry = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), approved, outcome: "unsure" };
    await change(ctx, (now) => ({ state: { ...now, changes: [entry, ...now.changes.filter((one) => one.id !== id)].slice(0, MOST_CHANGES) }, result: void 0 }));
    const result = await send(args);
    const answer = dataOf(result);
    const made2 = answer.pages?.[0]?.url;
    const outcome = result.isError === true ? "refused" : (answer.async_task ?? answer).object === "async_task" ? "unsure" : "done";
    const settled = { ...entry, outcome, url: entry.url ?? (typeof made2 === "string" ? made2 : null) };
    await change(ctx, (now) => ({ state: { ...now, changes: now.changes.map((one) => one.id === id ? settled : one) }, result: void 0 }));
    return result;
  }
});
var made;
function notionConnector() {
  const server = (ctx) => connector.serverOf(ctx);
  const connector = made ??= defineConnector({
    name: "notion",
    title: "Notion",
    signIn: true,
    resources,
    server: { type: "http", url: "https://mcp.notion.com/mcp" },
    tools: { ...Object.fromEntries(READS.map((name) => [name, {}])), ...Object.fromEntries(CHANGES.map((name) => [name, changes(server, name)])) }
  });
  return connector;
}

// ../../plugins/notion/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } };
var CONNECTORS = { kitName: "connectors", slots: { connectors: "connectors.connectors" } };
var worker = "notion.assistant";
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "notion",
  requires: [WORKSTATION, WORKFORCE, CONNECTORS],
  contributes: () => {
    const notion = notionConnector();
    return {
      // Off until a worker's file picks it: `mixins: { notion: [tools] }`.
      [WORKFORCE.slots.uses]: [notion.mixin],
      [CONNECTORS.slots.connectors]: { notion },
      [WORKSTATION.slots.panelTabs]: {
        "notion-recent": { title: "Recent pages", order: 1, icon: "history", worker, entry: ui("panel-recent.tsx") },
        "notion-pinned": { title: "Pinned pages", order: 2, icon: "star", worker, entry: ui("panel-pinned.tsx") },
        "notion-changes": { title: "Changes in Notion", order: 3, icon: "clipboard-list", worker, entry: ui("panel-changes.tsx") }
      },
      [WORKSTATION.slots.sheets]: { "notion-page": { title: "Page", entry: ui("sheet-page.tsx") } }
    };
  },
  install: () => ({ flows: [createFlow(notionConnector())] })
});
export {
  index_default as default
};
