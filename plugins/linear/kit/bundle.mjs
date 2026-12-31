// ../../plugins/linear/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit, defineMixin } from "@flow-state-dev/core";

// ../../plugins/linear/kit/connection.ts
import { utility } from "@flow-state-dev/core";
import { createMcpManager } from "@flow-state-dev/tools/mcp";
var keyOf = () => process.env.LINEAR_API_KEY?.trim() || void 0;
var outsideText = {
  warn: async (text, ctx) => {
    const ids = ["intent/utility", "intent/chat"].map((intent) => ctx.resolveModel.resolveId(intent)).filter((id) => !id.startsWith("intent/"));
    return ids.length === 0 ? utility.outsideTextLine({ verdict: "unchecked" }) : utility.outsideTextCheck({ model: [...new Set(ids)] }).warn(text, ctx);
  }
};
var connectTo = (key) => createMcpManager({ servers: [{ name: "linear", transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: { Authorization: `Bearer ${key}` } } }], outsideText });
async function connect(linear) {
  await linear.getTools();
  const [server] = linear.getCatalog().servers;
  if (server?.status === "connected") return void 0;
  await linear.close();
  return /\b401\b|unauthori[sz]ed|invalid.token/i.test(server?.error ?? "") ? "Linear didn't accept the key. Make a new one in Linear, save it under Plugins, Linear, and restart Workstation." : "Linear can't be reached.";
}

// ../../plugins/linear/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/linear/kit/schema.ts
import { z } from "zod";
var changeSchema = z.object({
  id: z.string(),
  tool: z.enum(["CreateIssue", "UpdateIssue", "PostComment"]),
  /** `ENG-12`, or null for a new issue Linear hasn't numbered yet. */
  issue: z.string().nullable().default(null),
  title: z.string(),
  url: z.string().nullable().default(null),
  /** What changed, one line each: `State: Todo → Done`. */
  lines: z.array(z.string()).default([]),
  /** The teammate that asked, by id. */
  by: z.string().nullable().default(null),
  at: z.number(),
  /** `unsure` from just before the call until Linear answers: a call that never answers may still have worked. */
  outcome: z.enum(["done", "refused", "unsure"])
});
var stateSchema = z.object({ changes: z.array(changeSchema).default([]) });
var EMPTY = { changes: [] };
var MOST_CHANGES = 200;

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
function createFlow(linear) {
  const check = handler({
    name: "check",
    inputSchema: z2.object({}),
    outputSchema: z2.object({ name: z2.string().nullable(), problem: z2.string().nullable() }),
    execute: async (_input, ctx) => {
      if (linear === void 0) return { name: null, problem: "There is no Linear key yet." };
      const problem = await connect(linear);
      if (problem !== void 0) return { name: null, problem };
      const answer = await linear.callTool("mcp__linear__GetCurrentUser", {}, { signal: ctx.signal });
      const name = answer.structuredContent?.user?.name;
      return typeof name === "string" ? { name, problem: null } : { name: null, problem: "Linear didn't say whose key this is." };
    }
  });
  const show = defineView({
    scope: "user",
    description: "Whether a key is set, and the changes made in Linear.",
    block: handler({
      name: "show",
      inputSchema: z2.object({}),
      outputSchema: stateSchema.extend({ hasKey: z2.boolean() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), hasKey: linear !== void 0 })
    })
  });
  return defineFlow({ kind: "linear", actions: { check: { inputSchema: check.inputSchema, block: check } }, views: { show } })({ id: "linear" });
}

// ../../plugins/linear/kit/tools.ts
import { handler as handler2 } from "@flow-state-dev/core";
import { getMcpToolMeta } from "@flow-state-dev/tools/mcp";
import { isUserTurn } from "@flow-state-dev/workforce";

// ../../plugins/linear/kit/card.ts
var ASKS = { CreateIssue: "Create this issue in Linear?", UpdateIssue: "Change this issue in Linear?", PostComment: "Post this comment in Linear?" };
var TYPES = { assignee: "User", delegate: "User", team: "Team", project: "Project", parent: "Issue", state: "WorkflowState", cycle: "Cycle", milestone: "ProjectMilestone" };
var BEFORE = { state: "status", priority: "priority", assignee: "assignee", dueDate: "dueDate", title: "title" };
var visible = (text) => text.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);
var oneLine = (text) => visible(text).replace(/\n/g, "\\n");
var ISSUE = { identifier: true, title: true, url: true, status: true, priority: true, assignee: true, dueDate: true };
var heading = (name) => name[0].toUpperCase() + name.slice(1).replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
var nameOf = (entity) => [entity.identifier, entity.title ?? entity.name].filter(Boolean).join(" ") || String(entity.id);
async function cardOf(linear, tool, args, signal) {
  const about = args.issue?.id ?? args.target?.id;
  const ids = Object.entries(TYPES).flatMap(([name, type]) => typeof args[name]?.id === "string" ? [{ type, id: args[name].id }] : []);
  const entities = [...about === void 0 ? [] : [{ type: "Issue", id: about }], ...ids];
  const answer = entities.length === 0 ? {} : await linear.callTool("mcp__linear__RetrieveEntities", { entities, selectByType: { Issue: ISSUE } }, { signal });
  const found = new Map((answer.structuredContent?.entities ?? []).map((entity) => [entity.id, entity]));
  const now = found.get(about);
  const words = (value) => {
    if (value === null || value === void 0 || value === "") return "none";
    if (typeof value !== "object") return oneLine(String(value));
    const { id } = value;
    const entity = found.get(id);
    if (entity !== void 0) return oneLine(nameOf(entity));
    const [only, ...more] = Object.values(value);
    return !Array.isArray(value) && more.length === 0 && typeof only !== "object" ? oneLine(String(only)) : oneLine(JSON.stringify(value));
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
  const body = [oneLine(now === void 0 ? title : nameOf(now)), ...lines, ...long === void 0 ? [] : ["", visible(long)]].join("\n");
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return { issue: now?.identifier ?? null, title: oneLine(title), url: now?.url ?? null, lines, prompt: `${ASKS[tool]}

${fence}text
${body}
${fence}` };
}

// ../../plugins/linear/kit/tools.ts
var READS = ["GetCurrentUser", "ListIssues", "SearchEntities", "RetrieveEntities", "QueryIssueActivity", "ListUsers"];
var CHANGES = ["CreateIssue", "UpdateIssue", "PostComment"];
var APPROVAL_TITLE = "Linear change";
var UNSURE = "Linear didn't confirm this, so it may or may not have been made. Read the issue before asking for it again.";
function approved(linear, tool, name) {
  const asking = handler2({
    name: tool.name,
    description: `${tool.description} The user approves it first.`,
    resources,
    execute: async (args, ctx) => {
      if (args.target !== void 0 && args.target?.type !== "Issue") throw new Error("Only an issue can be commented on here. Nothing was sent.");
      const { prompt, ...card } = await cardOf(linear, name, args, ctx.signal);
      const answer = await ctx.suspendForUser({ kind: "approval", title: APPROVAL_TITLE, prompt: isUserTurn(ctx) ? prompt : `${prompt}

Answer on the Linear page.` });
      if (answer.cancelled || !answer.approved) throw new Error("The user said no. Nothing was changed. Don't ask again.");
      const id = ctx.idempotencyKey ?? crypto.randomUUID();
      if (read(ctx).changes.some((one) => one.id === id)) throw new Error(UNSURE);
      const by = ctx.session?.state?.workerId;
      const entry = { id, tool: name, ...card, by: typeof by === "string" ? by : null, at: Date.now(), outcome: "unsure" };
      await change(ctx, (now) => ({ state: { changes: [entry, ...now.changes].slice(0, MOST_CHANGES) }, result: void 0 }));
      const result = await linear.callTool(tool.name, args, { signal: ctx.signal, ctx }).catch(() => {
        throw new Error(UNSURE);
      });
      const made = result.structuredContent?.issue ?? {};
      const settled = { ...entry, outcome: result.isError === true ? "refused" : "done", issue: entry.issue ?? made.identifier ?? null, url: entry.url ?? made.url ?? null };
      await change(ctx, (now) => ({ state: { changes: now.changes.map((one) => one.id === id ? settled : one) }, result: void 0 }));
      return result;
    }
  });
  return Object.assign(asking, { inputSchema: tool.inputSchema });
}
var linearTools = (linear) => async () => {
  await connect(linear);
  return (await linear.getTools()).flatMap((tool) => {
    const name = getMcpToolMeta(tool).mcp.originalName;
    return READS.includes(name) ? [tool] : CHANGES.includes(name) ? [approved(linear, tool, name)] : [];
  });
};

// ../../plugins/linear/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "linear",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => {
    const key = keyOf();
    return {
      // Off until a worker's file picks it: `mixins: { linear: [tools] }`.
      [WORKFORCE.slots.uses]: [defineMixin({ name: "linear", resources, presets: { tools: { tools: key === void 0 ? [] : linearTools(connectTo(key)) }, default: [] } })],
      [WORKSTATION.slots.pages]: { linear: { title: "Linear", icon: "kanban", entry: ui("main-page.tsx") } }
    };
  },
  install: () => {
    const key = keyOf();
    return { flows: [createFlow(key === void 0 ? void 0 : connectTo(key))] };
  }
});
export {
  index_default as default
};
