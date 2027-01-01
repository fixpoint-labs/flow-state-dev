// ../../plugins/linear/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/linear/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z3 } from "zod";

// ../../plugins/linear/kit/cards.ts
import { z } from "zod";
var GROUPS = ["status", "priority", "assignee", "project", "cycle", "label", "due", "none"];
var listCardSchema = z.object({
  title: z.string(),
  groupBy: z.enum(GROUPS).catch("status"),
  layout: z.enum(["list", "board"]).catch("list"),
  first: z.number().int().positive().optional().catch(void 0),
  groups: z.array(z.object({ title: z.string(), issues: z.array(z.string()) })).optional().catch(void 0)
});
var querySchema = z.object({
  view: z.record(z.string(), z.unknown()),
  filter: z.unknown().optional(),
  orderBy: z.unknown().optional(),
  orderDirection: z.unknown().optional(),
  archiveMode: z.unknown().optional()
});
var PAGE = 50;
var MOST_LISTED = 300;
var MOST_COUNTED = 1e3;
var MOST_TEXT = 6e3;
var DAY = 864e5;
var QUIET_DAYS = 14;
var ROW = { identifier: true, title: true, url: true, status: true, statusType: true, priority: true, assignee: true, dueDate: true, project: true, cycle: true, labels: true, updatedAt: true };
var nameOf = (value) => typeof value === "string" ? value : value?.name ?? null;
var rowOf = (issue) => ({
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
  labels: (issue.labels ?? []).flatMap((label) => nameOf(label) ?? []),
  updated: issue.updatedAt ?? null
});
var isDone = (row) => row.type === "completed";
var isDropped = (row) => row.type === "canceled" || row.type === "duplicate";
var plain = (text) => String(text ?? "").replace(/<\w+\s[^<>]*?label="([^"]*)"[^<>]*\/>/g, "$1");
async function ask(linear, tool, args, signal) {
  const answer = await linear.callTool(`mcp__linear__${tool}`, args, { signal });
  if (answer.isError === true || answer.structuredContent === void 0) throw new Error(answer.content?.[0]?.text ?? "Linear didn't answer.");
  return answer.structuredContent;
}
async function listOf(linear, query, signal, most = MOST_LISTED) {
  const page = (skip) => ask(linear, "ListIssues", { ...query, skip, limit: Math.min(PAGE, most - skip), select: ROW }, signal);
  const pages = [await page(0)];
  while (pages.at(-1).page?.hasMore === true && pages.length * PAGE < most) {
    const skips = Array.from({ length: 5 }, (_, i) => (pages.length + i) * PAGE).filter((skip) => skip < most);
    pages.push(...await Promise.all(skips.map(page)));
  }
  const found = new Map(pages.flatMap((one) => (one.issues ?? []).map((issue) => [issue.identifier, rowOf(issue)])));
  return { issues: [...found.values()], more: pages.at(-1).page?.hasMore === true, at: Date.now() };
}
var MOST_ENTITIES = 10;
async function issuesOf(linear, ids, signal) {
  const some = async (few) => (await ask(linear, "RetrieveEntities", { entities: few.map((id) => ({ type: "Issue", id })), selectByType: { Issue: ROW } }, signal)).entities.map(rowOf);
  const tens = Array.from({ length: Math.ceil(ids.length / MOST_ENTITIES) }, (_, i) => ids.slice(i * MOST_ENTITIES, (i + 1) * MOST_ENTITIES));
  const found = new Map((await Promise.all(tens.map(some))).flat().map((row) => [row.id, row]));
  const issues = await Promise.all(ids.map(async (id) => ({ id, issue: found.get(id) ?? (await some([id]))[0] ?? null })));
  return { issues, at: Date.now() };
}
var RELATION = { blocks: ["Blocks", "Blocked by"], duplicate: ["Duplicate of", "Duplicated by"] };
async function issueOf(linear, id, signal) {
  const select = {
    ...ROW,
    description: true,
    estimate: true,
    parentIssue: true,
    createdAt: true,
    subIssues: { select: ROW, limit: PAGE },
    relations: true,
    pullRequests: true
  };
  const { entities } = await ask(linear, "RetrieveEntities", { entities: [{ type: "Issue", id }], selectByType: { Issue: select } }, signal);
  const issue = entities[0];
  if (issue === void 0) return void 0;
  const history = await ask(linear, "QueryIssueActivity", { issues: [{ id }], limit: 10 }, signal);
  const description = String(issue.description ?? "");
  return {
    ...rowOf(issue),
    description: description.slice(0, MOST_TEXT),
    cut: description.length > MOST_TEXT,
    estimate: typeof issue.estimate === "number" ? issue.estimate : null,
    parent: issue.parentIssue ? { id: String(issue.parentIssue.identifier), title: String(issue.parentIssue.title) } : null,
    created: issue.createdAt ?? null,
    subs: (issue.subIssues?.items ?? []).map(rowOf),
    moreSubs: issue.subIssues?.page?.hasMore === true,
    relations: (issue.relations ?? []).map((one) => ({
      kind: RELATION[one.relationType]?.[one.direction === "inbound" ? 1 : 0] ?? "Related to",
      id: String(one.issue?.identifier),
      title: String(one.issue?.title)
    })),
    pulls: (issue.pullRequests ?? []).map((one) => ({ number: Number(one.number), title: String(one.title), url: String(one.url), status: String(one.status) })),
    history: entriesOf(history),
    at: Date.now()
  };
}
function entriesOf(answer) {
  const each = answer.results ?? [answer];
  return each.flatMap((one) => (one.timeline ?? []).map((entry) => ({ issue: String(one.issue?.identifier ?? ""), at: String(entry.at), type: String(entry.type), actor: plain(entry.actor), text: plain(entry.description).slice(0, 600) }))).sort((a, b) => b.at.localeCompare(a.at));
}
var HOLDER = {
  Project: { view: (id) => ({ type: "Project", projectId: id }), select: { name: true, url: true, status: true, health: true, lead: true, startDate: true, targetDate: true, milestones: { select: { name: true, targetDate: true, progressRatio: true } }, latestUpdate: { select: { body: true, createdAt: true, author: true } } } },
  Cycle: { view: (id) => ({ type: "Cycle", cycleId: id }), select: { name: true, url: true, startsAt: true, endsAt: true } },
  ProjectMilestone: { view: (id) => ({ type: "ProjectMilestone", projectMilestoneId: id }), select: { name: true, url: true, targetDate: true } }
};
var isHolder = (type) => typeof type === "string" && Object.hasOwn(HOLDER, type);
var tally = (keys) => [...keys.reduce((all, key) => all.set(key, (all.get(key) ?? 0) + 1), /* @__PURE__ */ new Map())];
async function progressOf(linear, type, id, signal) {
  const { entities } = await ask(linear, "RetrieveEntities", { entities: [{ type, id }], selectByType: { [type]: HOLDER[type].select } }, signal);
  const entity = entities[0];
  if (entity === void 0) return void 0;
  const { issues, more, at } = await listOf(linear, { view: HOLDER[type].view(entity.id) }, signal, MOST_COUNTED);
  const counted = issues.filter((row) => !isDropped(row));
  const open = counted.filter((row) => !isDone(row));
  const today = new Date(at).toISOString().slice(0, 10);
  const why = (row) => row.due !== null && row.due < today ? "Overdue" : row.priority === "Urgent" && row.type !== "started" ? "Urgent, not started" : row.type === "started" && row.updated !== null && at - Date.parse(row.updated) > QUIET_DAYS * DAY ? `Quiet for ${Math.floor((at - Date.parse(row.updated)) / DAY)} days` : void 0;
  const looks = open.flatMap((row) => why(row) === void 0 ? [] : [{ ...row, why: why(row) }]);
  return {
    type,
    id: String(entity.id),
    name: String(entity.name),
    url: entity.url ?? null,
    status: nameOf(entity.status),
    health: nameOf(entity.health),
    lead: nameOf(entity.lead),
    start: entity.startDate ?? entity.startsAt ?? null,
    end: entity.targetDate ?? entity.endsAt ?? null,
    update: entity.latestUpdate ? { text: String(entity.latestUpdate.body ?? "").slice(0, MOST_TEXT), by: nameOf(entity.latestUpdate.author), at: entity.latestUpdate.createdAt ?? null } : null,
    milestones: (entity.milestones ?? []).map((one) => ({ name: String(one.name), due: one.targetDate ?? null, done: Number(one.progressRatio ?? 0) })),
    done: counted.length - open.length,
    total: counted.length,
    dropped: issues.length - counted.length,
    statuses: tally(issues.map((row) => row.status)).map(([status, count]) => ({ status, type: issues.find((row) => row.status === status).type, count })),
    people: tally(open.map((row) => row.assignee ?? "")).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    looks: looks.slice(0, 20),
    moreLooks: Math.max(0, looks.length - 20),
    more,
    at
  };
}
function wordsOfList({ issues, more }) {
  const counts = (pick) => tally(issues.map(pick)).map(([name, count]) => `${name} ${count}`).join(", ");
  const lines = issues.slice(0, 100).map((row) => [row.id, row.title, row.status, row.priority, row.assignee ?? "nobody", ...row.due === null ? [] : [`due ${row.due}`]].join(" | "));
  return [
    `${issues.length}${more ? ", and more in Linear that weren't read" : ""}.`,
    ...issues.length === 0 ? [] : [`By status: ${counts((row) => row.status)}.`, `By priority: ${counts((row) => row.priority)}.`, "", ...lines],
    ...issues.length > 100 ? [`(${issues.length - 100} more are on the card.)`] : []
  ].join("\n");
}

// ../../plugins/linear/kit/schema.ts
import { z as z2 } from "zod";
var CHANGES = ["CreateIssue", "UpdateIssue", "PostComment"];
var changeSchema = z2.object({
  id: z2.string(),
  tool: z2.enum(CHANGES),
  /** `ENG-12`, or null for a new issue Linear hasn't numbered yet. */
  issue: z2.string().nullable().default(null),
  title: z2.string(),
  url: z2.string().nullable().default(null),
  /** What changed, one line each: `State: Todo → Done`. */
  lines: z2.array(z2.string()).default([]),
  /** The teammate that asked, by id. */
  by: z2.string().nullable().default(null),
  at: z2.number(),
  /** False when it was made without asking, as the user had set. */
  approved: z2.boolean().default(true),
  /** `unsure` from just before the call until Linear answers: a call that never answers may still have worked. */
  outcome: z2.enum(["done", "refused", "unsure"])
});
var pinSchema = z2.object({ id: z2.string(), title: z2.string() });
var stateSchema = z2.object({
  changes: z2.array(changeSchema).default([]),
  pins: z2.array(pinSchema).default([])
});
var EMPTY = { changes: [], pins: [] };
var MOST_CHANGES = 200;
var MOST_PINS = 50;

// ../../plugins/linear/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
var resources = {
  linear: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: EMPTY })
};
var refOf = (ctx) => ctx.resources.linear;
var parse = (raw) => {
  const read2 = stateSchema.safeParse(raw);
  return read2.success ? read2.data : EMPTY;
};
var read = (ctx) => parse(refOf(ctx).state);
async function change(ctx, next) {
  return await retryOnConflict(() => updateStateWith(refOf(ctx), (raw) => next(parse(raw))));
}

// ../../plugins/linear/kit/flow.ts
function createFlow({ server: linear, connect: connect2 }) {
  const reader = (name, inputSchema, ask2) => ({
    inputSchema,
    block: handler({
      name,
      inputSchema,
      execute: async (input, ctx) => {
        const problem = await connect2();
        if (problem !== void 0) throw new Error(problem);
        const found = await ask2(linear, input, ctx.signal);
        if (found === void 0) throw new Error("Linear doesn't have this any more.");
        return found;
      }
    })
  });
  const list = reader("list", z3.object({ query: querySchema, first: z3.number().int().positive().nullable() }), (server, { query, first }, signal) => listOf(server, query, signal, Math.min(first ?? MOST_LISTED, MOST_LISTED)));
  const issue = reader("issue", z3.object({ id: z3.string() }), (server, { id }, signal) => issueOf(server, id, signal));
  const progress = reader("progress", z3.object({ type: z3.enum(["Project", "Cycle", "ProjectMilestone"]), id: z3.string() }), (server, { type, id }, signal) => progressOf(server, type, id, signal));
  const pinned = reader("pinned", z3.object({ ids: z3.array(z3.string()).max(MOST_PINS) }), (server, { ids }, signal) => issuesOf(server, ids, signal));
  const pin = handler({
    name: "pin",
    inputSchema: pinSchema.extend({ on: z3.boolean() }),
    resources,
    execute: ({ on, ...issue2 }, ctx) => change(ctx, (now) => {
      const others = now.pins.filter((one) => one.id !== issue2.id);
      if (on && others.length >= MOST_PINS) throw new Error(`${MOST_PINS} issues are pinned already. Unpin one first.`);
      return { state: { ...now, pins: on ? [issue2, ...others] : others }, result: { pinned: on } };
    })
  });
  const show = defineView({
    scope: "user",
    description: "Whether a key is set, the changes made in Linear, and the issues the user pinned.",
    block: handler({
      name: "show",
      inputSchema: z3.object({}),
      outputSchema: stateSchema.extend({ hasKey: z3.boolean() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), hasKey: linear !== void 0 })
    })
  });
  return defineFlow({ kind: "linear", actions: { list, issue, progress, pinned, pin: { inputSchema: pin.inputSchema, block: pin } }, views: { show } })({ id: "linear" });
}

// ../../plugins/linear/kit/tools.ts
import { defineConnector } from "@flow-state-dev/tools/connectors";

// ../../plugins/linear/kit/card.ts
var ASKS = { CreateIssue: "Create this issue in Linear?", UpdateIssue: "Change this issue in Linear?", PostComment: "Post this comment in Linear?" };
var TYPES = { assignee: "User", delegate: "User", team: "Team", project: "Project", parent: "Issue", state: "WorkflowState", cycle: "Cycle", milestone: "ProjectMilestone" };
var BEFORE = { state: "status", priority: "priority", assignee: "assignee", dueDate: "dueDate", title: "title" };
var visible = (text) => text.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);
var oneLine = (text) => visible(text).replace(/\n/g, "\\n");
var ISSUE = { identifier: true, title: true, url: true, status: true, priority: true, assignee: true, dueDate: true };
var heading = (name) => name[0].toUpperCase() + name.slice(1).replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
var nameOf2 = (entity) => [entity.identifier, entity.title ?? entity.name].filter(Boolean).join(" ") || String(entity.id);
var UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
var HOLDS_ID = /^(ids?|is[A-Z]\w*|unrelatedTo)$/;
function withIds(value, change2, holds = false) {
  if (typeof value === "string") return holds ? change2(value) : value;
  if (Array.isArray(value)) return value.map((one) => withIds(one, change2, holds));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, name === "formFieldValues" ? one : withIds(one, change2, HOLDS_ID.test(name))]));
}
async function sentFor(linear, tool, args, signal) {
  if (tool === "CreateIssue" && !args.team && !args.template) throw new Error(`Nothing was sent: name the team, such as { key: "ENG" }. If you can't tell which, ask the user.`);
  const named = /* @__PURE__ */ new Set();
  withIds(args, (id) => (named.add(id), id));
  const numbers = [...named].filter((id) => /^[a-z]\w*-\d+$/i.test(id));
  const wrong = [...named].find((id) => !UUID.test(id) && !numbers.includes(id));
  if (wrong !== void 0) throw new Error(`Nothing was sent: "${wrong}" isn't an id. Look up the id first.`);
  const ids = new Map(
    await Promise.all(
      numbers.map(async (number) => {
        const answer = await linear.callTool("mcp__linear__RetrieveEntities", { entities: [{ type: "Issue", id: number }], selectByType: { Issue: { identifier: true } } }, { signal });
        const id = answer.structuredContent?.entities?.[0]?.id;
        if (typeof id !== "string") throw new Error(`Nothing was sent: Linear has no issue ${number}.`);
        return [number, id];
      })
    )
  );
  return { args: withIds(args, (id) => ids.get(id) ?? id), numbers: new Map([...ids].map(([number, id]) => [id, number])) };
}
var linesAfter = (lines, issue) => Object.entries(BEFORE).reduce((all, [name, field]) => {
  const value = issue[field]?.name ?? issue[field];
  if (name === "title" || typeof value !== "string") return all;
  return all.map((line) => line.startsWith(`${heading(name)}: `) ? `${line.slice(0, line.includes(" \u2192 ") ? line.lastIndexOf(" \u2192 ") + 3 : heading(name).length + 2)}${oneLine(value)}` : line);
}, lines);
async function cardOf(linear, tool, { args, numbers }, signal) {
  const about = args.issue?.id ?? args.target?.id;
  const ids = Object.entries(TYPES).flatMap(([name, type]) => typeof args[name]?.id === "string" ? [{ type, id: args[name].id }] : []);
  const entities = [...about === void 0 ? [] : [{ type: "Issue", id: about }], ...ids];
  const answer = entities.length === 0 ? {} : await linear.callTool("mcp__linear__RetrieveEntities", { entities, selectByType: { Issue: ISSUE } }, { signal });
  const found = new Map((answer.structuredContent?.entities ?? []).map((entity) => [entity.id, entity]));
  const now = found.get(about);
  if (about !== void 0 && now === void 0) throw new Error("Nothing was sent: Linear has no issue with that id.");
  const words = (value) => {
    if (value === null || value === void 0 || value === "") return "none";
    if (typeof value !== "object") return oneLine(String(value));
    const { id } = value;
    const entity = found.get(id);
    if (entity !== void 0) return oneLine(nameOf2(entity));
    const [only, ...more] = Object.values(value);
    return !Array.isArray(value) && more.length === 0 && typeof only !== "object" ? oneLine(String(only)) : oneLine([...numbers].reduce((text, [one, number]) => text.replaceAll(one, number), JSON.stringify(value)));
  };
  const was = (name) => {
    const before = now?.[BEFORE[name] ?? ""];
    return tool === "UpdateIssue" && BEFORE[name] !== void 0 && now !== void 0 ? `${words(before?.name ?? before)} \u2192 ` : "";
  };
  const title = now === void 0 ? String(args.title ?? about ?? "") : now.title;
  const rest = Object.entries(args).filter(([name]) => name !== "issue" && name !== "target" && !(name === "title" && tool === "CreateIssue"));
  const lines = rest.filter(([name]) => name !== "body" && !(name === "description" && typeof args.description === "string")).map(([name, value]) => `${heading(name)}: ${was(name)}${words(value)}`);
  if (args.target?.anchor !== void 0) lines.push(`Beside: ${words(args.target.anchor)}`);
  const long = args.body ?? (typeof args.description === "string" ? args.description : void 0);
  const body = [oneLine(now === void 0 ? title : nameOf2(now)), ...lines, ...long === void 0 ? [] : ["", visible(long)]].join("\n");
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return { issue: now?.identifier ?? null, title: oneLine(title), url: now?.url ?? null, lines, prompt: `${ASKS[tool]}

${fence}text
${body}
${fence}` };
}

// ../../plugins/linear/kit/connection.ts
import { utility } from "@flow-state-dev/core";
var keyOf = () => process.env.LINEAR_API_KEY?.trim() || void 0;
var outsideText = {
  warn: async (text, ctx) => {
    const ids = ["intent/utility", "intent/chat"].map((intent) => ctx.resolveModel.resolveId(intent)).filter((id) => !id.startsWith("intent/"));
    return ids.length === 0 ? utility.outsideTextLine({ verdict: "unchecked" }) : utility.outsideTextCheck({ model: [...new Set(ids)] }).warn(text, ctx);
  }
};

// ../../plugins/linear/kit/tools.ts
var READS = ["GetCurrentUser", "SearchEntities", "ListUsers"];
var SHOW = { type: "boolean", description: "Show the answer to the user as a card. False only when you look something up for yourself." };
var CARDS = {
  ListIssues: {
    description: `Shows the issues to the user as a card, up to ${MOST_LISTED} of them, whatever \`limit\`, \`skip\` and \`select\` say. Null only when you look something up for yourself.`,
    anyOf: [
      {
        type: "object",
        properties: {
          title: { type: "string", description: "What the list is, in a few words, such as Assigned to you." },
          groupBy: { type: "string", enum: GROUPS },
          layout: { type: "string", enum: ["list", "board"], description: "board: a column for each group. Only when the user asks for one." },
          first: { type: "integer", minimum: 1, description: "Only this many, when the user asked for a few." },
          groups: {
            type: "array",
            description: "Groups of your own in place of groupBy, such as Can start now, once you have read the issues. The rest go last, under Everything else.",
            items: { type: "object", properties: { title: { type: "string" }, issues: { type: "array", items: { type: "string" }, description: "Numbers, such as ENG-12." } }, required: ["title", "issues"] }
          }
        },
        required: ["title", "groupBy"]
      },
      { type: "null" }
    ]
  },
  RetrieveEntities: { ...SHOW, description: `${SHOW.description} An issue is shown in full, and a project, a cycle or a milestone as its progress.` },
  QueryIssueActivity: { ...SHOW, description: `${SHOW.description} It is shown as a timeline.` }
};
var SHOWN = "The user sees this as a card. Don't repeat it: add only what the card can't say.";
async function draw(linear, name, args, answer, ctx) {
  if (name === "QueryIssueActivity") {
    ctx.emit.data("linear:activity", { entries: entriesOf(answer.structuredContent ?? {}), at: Date.now() });
    return SHOWN;
  }
  const entities = args.entities;
  const values = await Promise.all(entities.map(({ type, id }) => type === "Issue" ? issueOf(linear, id, ctx.signal) : isHolder(type) ? progressOf(linear, type, id, ctx.signal) : void 0));
  const drawn = values.map((value, i) => {
    if (value === void 0) return `There is no card for ${entities[i].type} ${entities[i].id}.`;
    ctx.emit.data("total" in value ? "linear:progress" : "linear:issue", value);
    if (!("total" in value)) return void 0;
    const looks = value.looks.map((row) => `${row.id} ${row.title}: ${row.why}`);
    return [`${value.name}: ${value.done} of ${value.total} done${value.more ? ", counted over the first 1,000" : ""}. ${value.statuses.map((one) => `${one.status} ${one.count}`).join(", ")}.`, ...looks].join("\n");
  });
  return [SHOWN, ...drawn.filter((one) => one !== void 0)].join("\n\n");
}
var shown = (linear, name) => ({
  inputSchema: (own) => ({ ...own, properties: { ...own.properties, card: CARDS[name] }, required: [...own.required ?? [], "card"] }),
  run: async ({ card, ...args }, { ctx, send }) => {
    if (name === "ListIssues" && card) {
      const { title, first, ...look } = listCardSchema.parse(card);
      const query = querySchema.parse(args);
      const list = await listOf(linear(), query, ctx.signal, Math.min(first ?? MOST_LISTED, MOST_LISTED));
      const value = { title, query, first: first ?? null, ...look, ...list, more: first === void 0 && list.more };
      ctx.emit.data("linear:issues", value);
      const words2 = wordsOfList(value);
      const warning = await outsideText.warn({ source: "mcp__linear__ListIssues", text: words2 }, ctx);
      return { content: [...warning === void 0 ? [] : [warning], SHOWN, words2].map((text) => ({ type: "text", text })) };
    }
    const answer = await send(args);
    if (card !== true || answer.isError === true) return answer;
    const words = await draw(linear(), name, args, answer, ctx).catch((error) => {
      if (ctx.signal?.aborted) throw error;
      return "No card could be drawn, so answer in words.";
    });
    return { ...answer, content: [...answer.content, { type: "text", text: words }] };
  }
});
var changes = (linear, name) => {
  const cardFor = async (args, ctx) => {
    if (args.target !== void 0 && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
    const sent = await sentFor(linear(), name, args, ctx.signal);
    return { ...await cardOf(linear(), name, sent, ctx.signal), sent: sent.args };
  };
  return {
    prompt: async (args, ctx) => (await cardFor(args, ctx)).prompt,
    run: async (args, { ctx, id, approved, send }) => {
      const { prompt: _prompt, sent, ...card } = await cardFor(args, ctx);
      const by = ctx.session?.state?.workerId;
      const entry = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), approved, outcome: "unsure" };
      await change(ctx, (now) => ({ state: { ...now, changes: [entry, ...now.changes.filter((one) => one.id !== id)].slice(0, MOST_CHANGES) }, result: void 0 }));
      const result = await send(sent);
      const made2 = result.structuredContent?.issue ?? {};
      const settled = { ...entry, outcome: result.isError === true ? "refused" : "done", issue: entry.issue ?? made2.identifier ?? null, url: entry.url ?? made2.url ?? null, lines: linesAfter(entry.lines, made2) };
      await change(ctx, (now) => ({ state: { ...now, changes: now.changes.map((one) => one.id === id ? settled : one) }, result: void 0 }));
      ctx.emit.data("linear:change", settled);
      return result;
    }
  };
};
function connect(key) {
  const server = () => connector.server;
  const connector = defineConnector({
    name: "linear",
    title: "Linear",
    resources,
    server: key === void 0 ? void 0 : { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${key}` } },
    tools: {
      ...Object.fromEntries(READS.map((name) => [name, {}])),
      ...Object.fromEntries(Object.keys(CARDS).map((name) => [name, shown(server, name)])),
      ...Object.fromEntries(CHANGES.map((name) => [name, changes(server, name)]))
    }
  });
  return connector;
}
var made;
var linearConnector = () => made ??= connect(keyOf());

// ../../plugins/linear/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } };
var CONNECTORS = { kitName: "connectors", slots: { connectors: "connectors.connectors" } };
var CARDS2 = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } };
var worker = "linear.assistant";
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "linear",
  requires: [WORKSTATION, WORKFORCE, CONNECTORS, CARDS2],
  contributes: () => {
    const linear = linearConnector();
    return {
      // Off until a worker's file picks it: `mixins: { linear: [tools] }`.
      [WORKFORCE.slots.uses]: [linear.mixin],
      [CONNECTORS.slots.connectors]: { linear },
      [WORKSTATION.slots.panelTabs]: {
        "linear-recent": { title: "Recent issues", order: 1, icon: "history", worker, entry: ui("panel-recent.tsx") },
        "linear-pinned": { title: "Pinned issues", order: 2, icon: "star", worker, entry: ui("panel-pinned.tsx") },
        "linear-changes": { title: "Changes in Linear", order: 3, icon: "clipboard-list", worker, entry: ui("panel-changes.tsx") }
      },
      [WORKSTATION.slots.sheets]: { "linear-issue": { title: "Issue", entry: ui("sheet-issue.tsx") } },
      [CARDS2.slots.renderers]: Object.fromEntries(["issues", "issue", "progress", "activity", "change"].map((name) => [`data:linear:${name}`, { entry: ui(`card-${name}.tsx`) }]))
    };
  },
  install: () => ({ flows: [createFlow(linearConnector())] })
});
export {
  index_default as default
};
