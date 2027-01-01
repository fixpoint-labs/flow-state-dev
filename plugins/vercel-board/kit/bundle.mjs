// ../../plugins/vercel-board/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/vercel-board/kit/events.ts
import { defineSubscriptionServiceFlow, deriveWorkerSessionId, subscribe, unsubscribe } from "@flow-state-dev/workforce";

// ../../plugins/vercel-board/kit/schema.ts
import { z } from "zod";
var PROFILE = "workstation";
var channelSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/, "A channel is lower-case letters, digits and dashes, such as workstation or www/production.").max(100);
var actorSchema = z.object({
  /** `vercel:user:<id>+workstation`. */
  actor: z.string(),
  /** The Vercel account behind it, which Vercel checked: `vercel:user:<id>`. */
  principal: z.string(),
  /** What others write to mention it: `ada/workstation`. */
  handle: z.string()
});
var connectionSchema = z.object({
  team: z.object({ id: z.string(), name: z.string() }),
  /** A board's name, or null for the team's main one. */
  board: z.string().nullable(),
  channel: z.string(),
  /** Null until the board knows Workstation: a team's first post makes its board. */
  me: actorSchema.nullable()
});
var markSchema = z.object({ cursor: z.string().nullable(), at: z.number(), read: z.number() });
var stateSchema = z.object({
  connection: connectionSchema.nullable().default(null),
  /** What the relay may do by itself when one of the user's own agents writes. False: pass it on, and wait for the user's word. */
  trustOwn: z.boolean().default(false),
  /** The marks of the last while, the oldest first. Reading starts at the oldest, so a message whose delivery was lost is offered again. */
  marks: z.array(markSchema).default([]),
  /** The threads Workstation wrote in, by their first message. Only a thread's latest replies are read, which may no longer show it. */
  ours: z.array(z.string()).default([]),
  checkedAt: z.number().nullable().default(null),
  problem: z.string().nullable().default(null)
});
var EMPTY = stateSchema.parse({});

// ../../plugins/vercel-board/kit/board.ts
var MOST_REPLIES = 50;
var json = (text2) => {
  try {
    const data = JSON.parse(String(text2));
    return typeof data === "object" && data !== null ? data : void 0;
  } catch {
    return void 0;
  }
};
function dataOf(result) {
  if (result.structuredContent !== void 0) return result.structuredContent;
  for (const { text: text2 } of result.content ?? []) {
    const data = json(text2);
    if (data !== void 0) return data;
  }
  return {};
}
var scopeOf = ({ team, board }) => ({ teamId: team.id, ...board === null ? {} : { boardName: board }, as: PROFILE });
var Refused = class extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
};
async function ask(vercel, tool, args, signal) {
  const result = await vercel.callTool(`mcp__vercel-board__${tool}`, args, { signal });
  const data = dataOf(result);
  if (result.isError !== true) return data;
  const said = String(data.error?.message ?? data.message ?? result.content?.at(-1)?.text ?? "").slice(0, 300);
  const status = Number(data.error?.status ?? data.status ?? data.statusCode) || (/\b403\b|permission|forbidden/i.test(said) ? 403 : /\b404\b|no_board|not.found/i.test(said) ? 404 : void 0);
  if (status === 403) throw new Refused("Vercel doesn't let this sign-in open the team's board. Under Plugins, sign out of Vercel Board and sign in again, and choose this team on Vercel's page.", 403);
  throw new Refused(`Vercel refused this${said === "" ? "." : `: ${said}`}`, status);
}
var text = (value) => typeof value === "string" ? value : "";
function messageOf(raw) {
  if (raw === null || raw === void 0 || text(raw.id) === "" || raw.deleted === true) return null;
  return {
    id: raw.id,
    channel: text(raw.channel),
    text: text(raw.text),
    // Only what the board says of the author. A name alone proves nothing, so without an id nobody is taken for the user.
    actor: text(raw.by?.actor) || text(raw.author?.actor) || text(raw.author?.id),
    handle: text(raw.author?.handle) || text(raw.author?.name) || text(raw.author) || "someone",
    at: Date.parse(raw.createdAt) || 0,
    task: text(raw.task?.state) || null,
    taskFor: text(raw.task?.for) || null
  };
}
var principalOf = (actor) => actor.split("+")[0];
async function threadsOf(vercel, connection, { after, limit = 20 } = {}, signal) {
  const page = await ask(vercel, "list_board_threads", { ...scopeOf(connection), channel: connection.channel, limit, ...after == null ? {} : { after } }, signal);
  const threads = (page.threads ?? []).flatMap((one) => {
    const root = messageOf(one.message ?? one.root);
    return root === null ? [] : [{ root, replies: Number(one.replies ?? 0), last: messageOf(one.last) }];
  });
  return { threads: threads.reverse(), cursor: text(page.cursor) || null };
}
async function threadOf(vercel, connection, messageId, signal) {
  const found = await ask(vercel, "get_board_thread", { ...scopeOf(connection), messageId, latest: MOST_REPLIES }, signal);
  const messages = [found.message ?? found.root, ...found.replies ?? []].flatMap((one) => messageOf(one) ?? []);
  return { messages, earlier: Number(found.earlierReplies ?? 0) };
}
async function identityOf(vercel, connection, signal) {
  const found = await ask(vercel, "get_board_identity", scopeOf(connection), signal).catch((error) => {
    if (error instanceof Refused && error.status === 404) return {};
    throw error;
  });
  const me = found.me ?? found.identity ?? found;
  const actor = text(me.actor) || text(me.actor?.id) || text(me.id);
  if (actor === "") return null;
  return { actor, principal: text(me.principal) || principalOf(actor), handle: text(me.handle) || text(me.actor?.handle) };
}
function mentions(message, me) {
  const said = message.text.toLowerCase();
  const names = [`@[${me.actor.toLowerCase()}]`, ...me.handle === "" ? [] : [`@${me.handle.toLowerCase()}`]];
  return names.some((name) => said.includes(name)) || new RegExp(`(^|[^\\w@/])@${PROFILE}(?![\\w/-])`).test(said);
}
var isOwn = (message, me) => message.actor.toLowerCase() === me.actor.toLowerCase();
var wroteIn = (messages, me) => messages.some((one) => isOwn(one, me));
function forUs(messages, me, ours) {
  const first = messages.findIndex((one) => isOwn(one, me));
  const given = messages[0]?.taskFor?.toLowerCase() === me.actor.toLowerCase();
  return messages.filter((one, n) => !isOwn(one, me) && (given || (first < 0 ? ours : n > first) || mentions(one, me)));
}

// ../../plugins/vercel-board/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
var resources = {
  vercelBoard: defineResource({ ref: "vercel-board/state", scope: "user", flowIsolation: false, stateSchema, default: EMPTY })
};
var refOf = (ctx) => ctx.resources.vercelBoard;
var parse = (raw) => {
  const read2 = stateSchema.safeParse(raw);
  return read2.success ? read2.data : EMPTY;
};
var read = (ctx) => parse(refOf(ctx).state);
async function change(ctx, next) {
  await retryOnConflict(() => updateStateWith(refOf(ctx), (raw) => ({ state: { ...parse(raw), ...next(parse(raw)) }, result: void 0 })));
}

// ../../plugins/vercel-board/kit/events.ts
var RELAY = "vercel-board.relay";
var EVENTS = "vercel-board-events";
var DELIVER = "deliverSubscriptionEvent";
var PROVIDER = "vercel-board";
var MOST_TEXT = 3800;
var threadKey = ({ team, board, channel }) => `${PROVIDER}:${[team.id, board ?? "", channel].map(encodeURIComponent).join("/")}`;
var ofNow = (thread, ctx) => {
  const { connection } = read(ctx);
  return connection !== null && threadKey(connection) === thread;
};
var provider = {
  provider: PROVIDER,
  canRead: ofNow,
  // Its resources are what `canRead` and `trusts` read, on the delivery too.
  screens: { custom: { connected: { describe: "only from the board that is connected now", screen: (_event, { thread }, ctx) => ofNow(thread, ctx) ? void 0 : "another board is connected now", resources } } },
  // The user's own agents, where the user said so. Vercel checked the account behind each message; a profile's name is anyone's to pick.
  trusts: (event, _entry, ctx) => {
    const { connection, trustOwn } = read(ctx);
    return trustOwn && connection?.me != null && event.words !== void 0 && event.words.writers.every(({ id }) => principalOf(id) === connection.me.principal);
  }
};
var eventsFlow = (installation) => defineSubscriptionServiceFlow({ kind: EVENTS, provider, installation });
async function follow(ctx, connection) {
  const { userId, orgId } = ctx.session.identity;
  const sessionId = await deriveWorkerSessionId({ userId, orgId, flow: "agent", criteria: { worker: RELAY } });
  const followed = await subscribe(
    ctx,
    [provider],
    { provider: PROVIDER, thread: threadKey(connection), interest: "What others write to Workstation on the Vercel Board.", outsiders: true, screens: [{ screen: "custom", name: "connected" }] },
    { sessionId, flow: "agent", worker: RELAY }
  );
  if ("refused" in followed) throw new Error(`The board can't be followed: ${followed.refused}`);
  return followed.id;
}
var unfollow = async (ctx, connection) => void await unsubscribe(ctx, await follow(ctx, connection), "unsubscribed");
function eventOf(connection, me, root, message) {
  const reply = message.id !== root.id;
  const from = message.actor === "" ? "unknown" : message.actor;
  const heading2 = `${reply ? "A reply in a thread" : "A new thread"} on the Vercel Board, in ${connection.channel}. To answer, use message ID ${message.id}.`;
  const started = reply ? `
It began with this, by ${root.handle}: ${root.text.slice(0, 200)}` : "";
  return {
    provider: PROVIDER,
    threads: [threadKey(connection)],
    kind: "message",
    object: { id: message.id, version: 0 },
    sender: { id: from, name: message.handle, role: principalOf(from) === me.principal ? "member" : "outsider" },
    audience: "private",
    title: heading2 + started,
    text: message.text.length > MOST_TEXT ? `${message.text.slice(0, MOST_TEXT)}\u2026 (cut short: read the rest on the board)` : message.text,
    labels: [],
    url: `Message ID: ${message.id}`,
    received: Date.now(),
    at: message.at,
    words: { writers: [{ id: from, bot: false }], heading: heading2 }
  };
}

// ../../plugins/vercel-board/kit/flow.ts
import { defineFlow, defineView, dispatcher, handler, sequencer } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import { subscriptionResources } from "@flow-state-dev/workforce";
import { z as z2 } from "zod";
var teamSchema = connectionSchema.shape.team;
var OFFERED_MS = 15 * 6e4;
var PAGE = 50;
var MOST_PAGES = 5;
var MOST_OURS = 500;
var none = z2.object({});
var none404 = (error) => {
  if (error instanceof Refused && error.status === 404) return {};
  throw error;
};
var deliverySchema = z2.object({ subscription: z2.string(), event: z2.unknown() });
function createFlow({ serverOf, connect, look, resources: connectorResources }) {
  const resources2 = { ...connectorResources, ...subscriptionResources };
  const vercelOf = async (ctx) => {
    const problem = await connect(ctx);
    if (problem !== void 0) throw new Error(problem);
    return serverOf(ctx);
  };
  const connectionOf = (ctx) => {
    const { connection } = read(ctx);
    if (connection === null) throw new Error("No board is connected.");
    return connection;
  };
  const startAt = async (ctx, connection) => {
    const { threads: threads2 = [], cursor = null } = await threadsOf(await vercelOf(ctx), connection, { limit: 1 }, ctx.signal).catch(none404);
    return { marks: [{ cursor, at: newest(threads2) + 1, read: Date.now() }], empty: threads2.length === 0 };
  };
  const teams = handler({
    name: "teams",
    inputSchema: none,
    resources: resources2,
    execute: async (_input, ctx) => {
      const found = await ask(await vercelOf(ctx), "list_teams", { limit: 100 }, ctx.signal);
      const listed = Array.isArray(found) ? found : found.teams ?? [];
      return { teams: listed.map((team) => ({ id: String(team.id), name: String(team.name || team.slug || team.id) })) };
    }
  });
  const boards = handler({
    name: "boards",
    inputSchema: z2.object({ team: z2.string() }),
    resources: resources2,
    execute: async ({ team }, ctx) => {
      const found = await ask(await vercelOf(ctx), "list_boards", { teamId: team }, ctx.signal).catch(none404);
      return { boards: (found.boards ?? []).map((board) => ({ name: String(board.name), main: board.default === true || board.isDefault === true, private: board.private === true })) };
    }
  });
  const connectBoard = handler({
    name: "connectBoard",
    inputSchema: z2.object({ team: teamSchema, board: z2.string().max(200).nullable(), channel: channelSchema }),
    resources: resources2,
    execute: async ({ team, board, channel }, ctx) => {
      const before = read(ctx).connection;
      const me = await identityOf(await vercelOf(ctx), { team, board }, ctx.signal);
      const connection = { team, board, channel, me };
      const { marks, empty } = await startAt(ctx, connection);
      if (before !== null) await unfollow(ctx, before);
      await change(ctx, () => ({ connection, marks, ours: [], problem: null, checkedAt: Date.now() }));
      return { empty };
    }
  });
  const post = handler({
    name: "post",
    description: "Posts the channel's first message, whose whole text the user was shown and pressed a button for.",
    inputSchema: z2.object({ text: z2.string().trim().min(1).max(2e3), key: z2.string().min(8).max(64) }),
    resources: resources2,
    execute: async ({ text: text2, key }, ctx) => {
      const connection = connectionOf(ctx);
      const vercel = await vercelOf(ctx);
      await ask(vercel, "start_board_thread", { ...scopeOf(connection), channel: connection.channel, text: text2, idempotencyKey: key }, ctx.signal);
      const me = connection.me ?? await identityOf(vercel, connection, ctx.signal);
      await change(ctx, (now) => now.connection === null ? {} : { connection: { ...now.connection, me } });
      return { posted: true };
    }
  });
  const leave = handler({
    name: "leave",
    inputSchema: none,
    resources: resources2,
    execute: async (_input, ctx) => {
      const { connection } = read(ctx);
      if (connection !== null) await unfollow(ctx, connection);
      await change(ctx, () => ({ connection: null, marks: [], ours: [], problem: null, checkedAt: null, trustOwn: false }));
      return {};
    }
  });
  const trust = handler({
    name: "trust",
    inputSchema: z2.object({ on: z2.boolean() }),
    resources: resources2,
    execute: async ({ on }, ctx) => {
      await change(ctx, () => ({ trustOwn: on }));
      return {};
    }
  });
  const threads = handler({
    name: "threads",
    inputSchema: none,
    resources: resources2,
    execute: async (_input, ctx) => {
      const { threads: found = [] } = await threadsOf(await vercelOf(ctx), connectionOf(ctx), {}, ctx.signal).catch(none404);
      return { threads: found };
    }
  });
  const thread = handler({
    name: "thread",
    inputSchema: z2.object({ id: z2.string().min(1).max(200) }),
    resources: resources2,
    execute: async ({ id }, ctx) => threadOf(await vercelOf(ctx), connectionOf(ctx), id, ctx.signal)
  });
  const fetchNew = handler({
    name: "fetchNew",
    inputSchema: none,
    outputSchema: z2.array(deliverySchema),
    resources: resources2,
    execute: async (_input, ctx) => {
      const { connection, marks } = read(ctx);
      if (connection === null || look(ctx).status === "signed-out") return [];
      try {
        const vercel = await vercelOf(ctx);
        const me = connection.me ?? await identityOf(vercel, connection, ctx.signal);
        if (me === null) return [];
        const kept = marks.slice(Math.max(0, marks.findLastIndex((mark) => mark.read <= Date.now() - OFFERED_MS)));
        const from = kept[0] ?? { cursor: null, at: Date.now() };
        const threads2 = [];
        let { cursor } = from;
        for (let pages = 0; pages < MOST_PAGES && threads2.length === pages * PAGE; pages += 1) {
          const page = await threadsOf(vercel, connection, { after: cursor, limit: PAGE }, ctx.signal);
          threads2.push(...page.threads);
          cursor = page.cursor ?? cursor;
        }
        const news = [];
        const ours = new Set(read(ctx).ours);
        for (const { root } of threads2) {
          const { messages } = await threadOf(vercel, connection, root.id, ctx.signal);
          news.push(...forUs(messages, me, ours.has(root.id)).filter((message) => message.at >= from.at).map((message) => ({ root, message })));
          if (wroteIn(messages, me)) ours.add(root.id);
        }
        const last = kept.at(-1);
        const reached = last !== void 0 && last.cursor === cursor ? [] : [{ cursor, at: Math.max(last?.at ?? 0, newest(threads2)), read: Date.now() }];
        const subscription = news.length === 0 ? "" : await follow(ctx, connection);
        await change(
          ctx,
          (now) => (
            // Another board was connected meanwhile: its own marks stand.
            now.connection?.team.id !== connection.team.id || now.connection.board !== connection.board || now.connection.channel !== connection.channel ? {} : { connection: { ...now.connection, me }, marks: [...kept, ...reached], ours: [...ours].slice(-MOST_OURS), checkedAt: Date.now(), problem: null }
          )
        );
        return news.sort((a, b) => a.message.at - b.message.at).map(({ root, message }) => ({ subscription, event: eventOf(connection, me, root, message) }));
      } catch (error) {
        if (ctx.signal?.aborted) throw error;
        await change(ctx, () => ({ problem: errorText(error).slice(0, 400), checkedAt: Date.now() }));
        return [];
      }
    }
  });
  const deliver = dispatcher({ name: "deliver", action: DELIVER, flowKind: EVENTS, inputSchema: deliverySchema, session: { key: ({ subscription }) => `deliver-${subscription}` } });
  const check = sequencer({ name: "check", inputSchema: none }).step(fetchNew).forEach(deliver, { maxConcurrency: 1 });
  const show = defineView({
    scope: "user",
    description: "Whether the user is signed in to Vercel, which board is connected, and when it was last checked.",
    block: handler({
      name: "show",
      inputSchema: none,
      outputSchema: stateSchema.omit({ marks: true, ours: true }).extend({ signedIn: z2.boolean() }),
      resources: resources2,
      execute: (_input, ctx) => {
        const { marks: _marks, ours: _ours, ...shown } = read(ctx);
        return { ...shown, signedIn: look(ctx).status !== "signed-out" };
      }
    })
  });
  const actions = { teams, boards, connectBoard, post, leave, trust, threads, thread, check };
  return defineFlow({
    kind: "vercel-board",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])),
    views: { show },
    // A minute's reading kept for a day is plenty.
    session: { retention: { maxAge: "24h" } },
    schedules: { static: { check: { cron: "* * * * *", input: {}, block: check, description: "Reads what is new in the connected channel. No model is asked." } } }
  })({ id: "vercel-board" });
}
var newest = (threads) => Math.max(0, ...threads.map(({ root, last }) => Math.max(root.at, last?.at ?? 0)));

// ../../plugins/vercel-board/kit/tools.ts
import { createHash } from "node:crypto";
import { defineConnector } from "@flow-state-dev/tools/connectors";
var READS = ["list_board_threads", "get_board_thread", "list_board_channels", "list_board_actors", "list_board_tasks"];
var WRITES = {
  start_board_thread: "Post this on your Vercel Board?",
  reply_to_board_thread: "Reply with this on your Vercel Board?",
  create_board_task: "Put this task on your Vercel Board?",
  claim_board_task: "Take this task on your Vercel Board?",
  update_board_task_claim: "Settle this task on your Vercel Board?",
  manage_board_task: "Change this task on your Vercel Board?"
};
var SET = ["teamId", "boardName", "as", "asUser", "idempotencyKey", "sync"];
function connected(ctx) {
  const { connection } = read(ctx);
  if (connection === null) throw new Error("No board is connected. Tell the user to open the Board tab beside this conversation and connect one. Nothing was sent.");
  return connection;
}
var withoutSet = (args) => Object.fromEntries(Object.entries(args).filter(([name]) => !SET.includes(name)));
var inputSchema = (own) => ({ ...own, properties: withoutSet(own.properties ?? {}), required: (own.required ?? []).filter((name) => !SET.includes(name)) });
var visible = (text2) => text2.replace(/[^\P{C}\n\t\u200d]/gu, (char) => `\\u{${char.codePointAt(0).toString(16)}}`);
var line = (value) => visible(typeof value === "string" ? value : JSON.stringify(value)).replace(/\n/g, "\\n");
var wrapped = (text2) => text2.replace(/^(?=.{73}).*$/gm, (long) => long.replace(/(.{40,70}?\S)(?=\s)(?=.{12})\s/g, "$1\n  "));
var heading = (name) => name[0].toUpperCase() + name.slice(1).replace(/([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`);
async function promptOf(connector, question, args, ctx) {
  const connection = connected(ctx);
  const { text: text2, messageId, taskId, token: _token, ...others } = withoutSet(args);
  const into = messageId ?? taskId;
  const root = into === void 0 ? void 0 : (await threadOf(connector.serverOf(ctx), connection, String(into), ctx.signal)).messages[0];
  const body = [
    `Board: ${line(connection.board ?? "the main board")} of ${line(connection.team.name)}`,
    ...root === void 0 ? [] : [`Under: ${line(root.text.slice(0, 200))}`, `Started by: ${line(root.handle)}, in ${line(root.channel)}`],
    ...Object.entries(others).map(([name, value]) => `${heading(name)}: ${line(value)}`),
    ...text2 === void 0 ? [] : ["", wrapped(visible(String(text2)))]
  ].join("\n");
  const fence = "`".repeat(Math.max(2, ...[...body.matchAll(/`+/g)].map((run) => run[0].length)) + 1);
  return `${question} Everyone who can open the channel reads it.

${fence}text
${body}
${fence}`;
}
var made;
function boardConnector() {
  const reading = { permission: "allow", inputSchema, run: (args, { ctx, send }) => send({ ...withoutSet(args), ...scopeOf(connected(ctx)) }) };
  const posts = /* @__PURE__ */ new Set(["start_board_thread", "reply_to_board_thread", "create_board_task"]);
  const writing = (name, question) => ({
    permission: "ask",
    inputSchema,
    prompt: (args, ctx) => promptOf(connector, question, args, ctx),
    run: (args, { ctx, id, send }) => send({
      ...withoutSet(args),
      ...scopeOf(connected(ctx)),
      // The same on each try of one call, so the board never takes it twice.
      ...posts.has(name) ? { idempotencyKey: createHash("sha256").update(id).digest("hex").slice(0, 32) } : {}
    })
  });
  const connector = made ??= defineConnector({
    name: "vercel-board",
    title: "Vercel Board",
    signIn: true,
    resources,
    server: { type: "http", url: "https://mcp.vercel.com" },
    tools: { ...Object.fromEntries(READS.map((name) => [name, reading])), ...Object.fromEntries(Object.entries(WRITES).map(([name, question]) => [name, writing(name, question)])) }
  });
  return connector;
}

// ../../plugins/vercel-board/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", flows: "workforce.flows" } };
var CONNECTORS = { kitName: "connectors", slots: { connectors: "connectors.connectors" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "vercel-board",
  requires: [WORKSTATION, WORKFORCE, CONNECTORS],
  contributes: () => {
    const board = boardConnector();
    return {
      // Off until a worker's file picks it: `mixins: { vercel-board: [tools] }`.
      [WORKFORCE.slots.uses]: [board.mixin],
      [WORKFORCE.slots.flows]: { "vercel-board": (installation) => [eventsFlow(installation)] },
      [CONNECTORS.slots.connectors]: { "vercel-board": board },
      [WORKSTATION.slots.panelTabs]: {
        "vercel-board-threads": { title: "Board", icon: "message", worker: RELAY, entry: ui("panel-board.tsx") },
        "vercel-board-connect": { title: "Connect other tools", icon: "link", worker: RELAY, entry: ui("panel-tools.tsx") }
      },
      [WORKSTATION.slots.sheets]: { "vercel-board-thread": { title: "Thread", entry: ui("sheet-thread.tsx") } }
    };
  },
  install: () => ({ flows: [createFlow(boardConnector())] })
});
export {
  index_default as default
};
