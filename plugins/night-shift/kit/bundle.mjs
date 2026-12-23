// ../../plugins/night-shift/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/night-shift/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/night-shift/ui/rules.ts
var NO_JOBS = { startedAt: null, jobs: [], version: 0 };
var MOST_JOBS = 8;
var LONGEST = { text: 600, line: 140, quote: 300, said: 6e4, refused: 400 };
var CHECK_MS = 3 * 6e4;
var HAND_OVER_MS = 6e4;
var Refused = class extends Error {
};
var oneLine = (text) => text.trim().replace(/\s+/g, " ");
var cut = (text, most) => text.length > most ? `${text.slice(0, most - 1)}\u2026` : text;
var kept = (said) => said.length > LONGEST.said ? `${said.slice(0, LONGEST.said)}

[Cut here: the answer is longer than a list keeps.]` : said;
var level = (text) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2014]/g, "-").replace(/\u00a0/g, " ");
function quoteFrom(said, quote) {
  const shown = oneLine(plain(said));
  for (const [source, wanted] of [[shown, oneLine(quote)], [shown, oneLine(plain(quote))], [oneLine(said), oneLine(quote)]]) {
    if (wanted.length > LONGEST.quote || wanted.length < Math.min(12, source.length)) continue;
    const at = level(source).indexOf(level(wanted));
    if (at !== -1) return source.slice(at, at + wanted.length);
  }
  return void 0;
}
var isDone = (job2) => job2.ending !== null && (job2.settled || job2.signed?.as === "done");
var isOpen = (job2) => job2.taskId !== null && job2.ending === null;
var onward = (job2, taskId, next) => ({
  ...job2,
  turn: job2.turn + 1,
  next,
  taskId,
  handedAt: null,
  refused: null,
  before: job2.ending === null ? job2.before : { taskId: job2.taskId, ending: job2.ending, signed: job2.signed, settled: job2.settled },
  ending: null,
  signed: null,
  settled: false
});
var isHanded = (job2, now) => job2.handedAt !== null && now - job2.handedAt < HAND_OVER_MS;
function changed(list, edit2, fresh) {
  const jobOf = (id2) => {
    const job2 = list.jobs.find((one) => one.id === id2);
    if (job2 === void 0) throw new Refused("That job isn't on the list any more.");
    return job2;
  };
  const put = (job2) => ({ ...list, jobs: list.jobs.map((one) => one.id === job2.id ? job2 : one) });
  const keep = (jobs) => jobs.length === list.jobs.length ? list : { startedAt: jobs.length === 0 ? null : list.startedAt, jobs };
  switch (edit2.do) {
    case "add": {
      const text = edit2.job.text.trim();
      if (text === "") throw new Refused("Say what should be done.");
      if (text.length > LONGEST.text) throw new Refused(`That's too long for one job. Keep it under ${LONGEST.text} characters.`);
      if (list.jobs.some((one) => one.id === edit2.job.id)) return list;
      if (list.jobs.length >= MOST_JOBS) throw new Refused(`The list holds ${MOST_JOBS} jobs.`);
      if (list.jobs.some((one) => one.to === edit2.job.to && oneLine(one.text).toLowerCase() === oneLine(text).toLowerCase())) throw new Refused(`${edit2.job.toName} already has that job.`);
      return { ...list, jobs: [...list.jobs, { ...edit2.job, text, turn: 0, next: fresh, handedAt: list.startedAt === null ? null : edit2.at, taskId: null, refused: null, ending: null, signed: null, settled: false, before: null }] };
    }
    case "drop": {
      return keep(list.jobs.filter((one) => one.id !== edit2.id));
    }
    case "start":
      if (list.startedAt !== null) throw new Refused("These jobs have already started.");
      if (list.jobs.length === 0) throw new Refused("There are no jobs to start.");
      return { ...list, startedAt: edit2.at, jobs: list.jobs.map((job2) => ({ ...job2, handedAt: edit2.at })) };
    case "hand": {
      const job2 = jobOf(edit2.id);
      if (list.startedAt === null) throw new Refused("The jobs haven't been started.");
      if (edit2.turn !== job2.turn) throw new Refused("That job has moved on in another window. Read it again first.");
      if (isOpen(job2)) throw new Refused("That job is already under way.");
      if (isHanded(job2, edit2.at)) throw new Refused("That job is just being handed over.");
      return put({ ...job2, handedAt: edit2.at, refused: null });
    }
    case "filed": {
      const job2 = jobOf(edit2.id);
      if (edit2.taskId === job2.taskId) return put({ ...job2, handedAt: null, refused: null });
      if (edit2.turn !== job2.turn + 1) return list;
      return put(onward(job2, edit2.taskId, fresh));
    }
    case "refused":
      return put({ ...jobOf(edit2.id), handedAt: null, refused: cut(oneLine(edit2.why), LONGEST.refused) });
    case "clear":
      return keep(list.jobs.filter((one) => !(isDone(one) && edit2.ids.includes(one.id))));
    case "settle": {
      const job2 = jobOf(edit2.id);
      if (edit2.turn !== job2.turn) throw new Refused("That job has moved on in another window. Read it again first.");
      if (job2.ending === null) throw new Refused("That job hasn't finished yet.");
      return put({ ...job2, settled: edit2.done });
    }
    case "ended": {
      const job2 = list.jobs.find((one) => one.id === edit2.id);
      if (job2 === void 0) return list;
      const now = edit2.taskId === job2.taskId ? job2 : edit2.key === job2.next ? onward(job2, edit2.taskId, fresh) : void 0;
      if (now === void 0) return list;
      if (edit2.ending.how === "cancelled" && now.before !== null) return put({ ...now, ...now.before, before: null });
      return put({ ...now, handedAt: null, refused: null, ending: { ...edit2.ending, said: kept(edit2.ending.said) }, signed: null, before: null });
    }
    case "sign": {
      const job2 = list.jobs.find((one) => one.taskId === edit2.taskId);
      if (job2 === void 0) throw new Refused("That task isn't a job on the list.");
      if (job2.ending === null) throw new Refused("That job hasn't finished yet.");
      if (job2.ending.how !== "completed" && edit2.as === "done") throw new Refused("That task failed, so the job isn't done.");
      const line = oneLine(edit2.line);
      if (line === "") throw new Refused("Say it in one line.");
      if (line.length > LONGEST.line) throw new Refused(`Too long. Keep the line under ${LONGEST.line} characters.`);
      const { how, said } = job2.ending;
      if (how !== "completed" || said.trim() === "") return put({ ...job2, signed: { as: edit2.as, line, quote: null } });
      const quote = quoteFrom(said, edit2.quote);
      if (quote === void 0) throw new Refused(`Those words aren't in the answer. Copy one passage exactly as it is written there, up to ${LONGEST.quote} characters.`);
      return put({ ...job2, signed: { as: edit2.as, line, quote } });
    }
  }
}
function apply(list, edit2, fresh) {
  const next = changed(list, edit2, fresh);
  return next === list ? list : { ...next, version: list.version + 1 };
}
var isLeft = (list, job2, now) => list.startedAt !== null && job2.taskId === null && !isHanded(job2, now);
var wordsOf = (output) => {
  if (typeof output === "string") return output;
  const { answer: answer2, text } = output ?? {};
  const words = answer2 ?? text;
  return typeof words === "string" ? words : "";
};
function plain(said) {
  const code = [];
  const aside = (_mark, inner) => `\uE000${code.push(inner) - 1}\uE001`;
  return said.replace(/```[^\n]*\n([^]*?)```/g, aside).replace(/`([^`\n]+)`/g, aside).replace(/\[([^\]\n]+)\]\((https?:[^\s)]+)\)/g, "$1 ($2)").replace(/(?<!\w)(\*\*|__)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, "$2").replace(/^#+\s+/gm, "").replace(/^\s*[-*]\s+/gm, "\u2022 ").replace(/\ue000(\d+)\ue001/g, (mark2, at) => code[Number(at)] ?? mark2).trim();
}
var wordCount = (text) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

// ../../plugins/night-shift/kit/store.ts
import { randomUUID } from "node:crypto";
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";
var id = z.string().min(1).max(80);
var ending = z.object({ how: z.enum(["completed", "errored", "cancelled"]), said: z.string(), at: z.number() }).nullable();
var signed = z.object({ as: z.enum(["done", "blocked", "needs"]), line: z.string(), quote: z.string().nullable() }).nullable();
var job = z.object({ id, text: z.string(), to: id, toName: z.string().max(80), codeWith: z.string().max(80).nullable() });
var listSchema = z.object({
  startedAt: z.number().nullable(),
  jobs: z.array(
    job.extend({
      turn: z.number(),
      next: z.string(),
      handedAt: z.number().nullable(),
      taskId: z.string().nullable(),
      refused: z.string().nullable(),
      ending,
      signed,
      settled: z.boolean(),
      before: z.object({ taskId: z.string().nullable(), ending, signed, settled: z.boolean() }).nullable().default(null)
    })
  ),
  version: z.number()
});
var editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("add"), job }),
  z.object({ do: z.literal("drop"), id }),
  z.object({ do: z.literal("start") }),
  z.object({ do: z.literal("hand"), id, turn: z.number().int().nonnegative() }),
  z.object({ do: z.literal("filed"), id, turn: z.number().int().positive(), taskId: id }),
  z.object({ do: z.literal("refused"), id, why: z.string() }),
  z.object({ do: z.literal("settle"), id, turn: z.number().int().positive(), done: z.boolean() }),
  z.object({ do: z.literal("clear"), ids: z.array(id).max(50) })
]);
var resources = {
  nightShift: defineResource({ scope: "user", flowIsolation: false, stateSchema: listSchema, default: NO_JOBS })
};
var refOf = (ctx) => ctx.resources.nightShift;
var readList = (ctx) => refOf(ctx).state;
async function editList(ctx, edit2) {
  const fresh = randomUUID();
  return await retryOnConflict(() => updateStateWith(refOf(ctx), (now) => {
    try {
      const list = apply(now, edit2, fresh);
      return { state: list, result: { list } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { list: now, refused: error.message } };
    }
  }));
}

// ../../plugins/night-shift/kit/flow.ts
var editInput = z2.object({ edit: editSchema });
var edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The list after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z2.object({ list: listSchema, refused: z2.string().optional() }),
  resources,
  execute: async ({ edit: edit2 }, ctx) => await editList(ctx, edit2.do === "start" || edit2.do === "add" || edit2.do === "hand" ? { ...edit2, at: Date.now() } : edit2)
});
var show = defineView({
  scope: "user",
  description: "The jobs on the list, and how each one ended.",
  block: handler({ name: "show", inputSchema: z2.object({}), outputSchema: listSchema, resources, execute: (_input, ctx) => readList(ctx) })
});
var waiting = defineView({
  scope: "user",
  description: "How many jobs wait for the user.",
  block: handler({ name: "waiting", inputSchema: z2.object({}), outputSchema: z2.number(), resources, execute: (_input, ctx) => {
    const list = readList(ctx);
    return list.jobs.filter((job2) => job2.ending !== null && !job2.settled && job2.signed?.as === "needs" || isLeft(list, job2, Date.now())).length;
  } })
});
var createFlow = () => defineFlow({ kind: "night-shift", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show, waiting } })({ id: "night-shift" });

// ../../plugins/night-shift/kit/heard.ts
import { handler as handler2 } from "@flow-state-dev/core";
import { z as z3 } from "zod";
var settled = z3.object({
  notice: z3.object({ ending: z3.string(), output: z3.unknown().optional(), error: z3.string().optional() }).passthrough(),
  task: z3.object({ id: z3.string(), metadata: z3.record(z3.unknown()).optional() }).passthrough()
}).passthrough();
var mark = z3.object({ job: z3.string(), key: z3.string() });
var hearEnding = handler2({
  name: "night-shift-hear-ending",
  inputSchema: settled,
  outputSchema: z3.void(),
  resources,
  execute: async ({ notice, task }, ctx) => {
    const job2 = mark.safeParse(task.metadata?.nightShift);
    const how = z3.enum(["completed", "errored", "cancelled"]).safeParse(notice.ending);
    if (!job2.success || !how.success) return;
    await editList(ctx, {
      do: "ended",
      id: job2.data.job,
      key: job2.data.key,
      taskId: task.id,
      ending: { how: how.data, said: how.data === "completed" ? wordsOf(notice.output) : notice.error ?? "", at: Date.now() }
    });
  }
});

// ../../plugins/night-shift/kit/main-screen.ts
var MAIN_SCREEN_SLOTS = {
  pages: "teammates.pages",
  sidebars: "teammates.sidebars",
  sectionItems: "teammates.sectionItems",
  sheets: "teammates.sheets"
};
function hasPages(input) {
  const { hasSlot } = input;
  return hasSlot?.(MAIN_SCREEN_SLOTS.pages) ?? false;
}
function mainScreen(input, screen) {
  const { slug, title, icon, waiting: waiting2, page, sidebar, fallback } = screen;
  if (!hasPages(input)) {
    return {
      [MAIN_SCREEN_SLOTS.sectionItems]: { [`workers/${slug}`]: { opens: `${slug}/main`, entry: fallback.row } },
      [MAIN_SCREEN_SLOTS.sheets]: { [`${slug}/main`]: { title, entry: fallback.sheet } }
    };
  }
  const tab = { title, ...icon === void 0 ? {} : { icon }, ...waiting2 === void 0 ? {} : { waiting: waiting2 } };
  if (sidebar === void 0) return { [MAIN_SCREEN_SLOTS.pages]: { [slug]: { ...tab, entry: page } } };
  return {
    [MAIN_SCREEN_SLOTS.pages]: { [slug]: { title, ...icon === void 0 ? {} : { icon }, entry: page } },
    [MAIN_SCREEN_SLOTS.sidebars]: { [slug]: { ...tab, opens: slug, entry: sidebar } }
  };
}
function fills(...sets) {
  const all = {};
  for (const set of sets) {
    for (const [slot, given] of Object.entries(set)) {
      const had = all[slot];
      all[slot] = had === void 0 ? given : Array.isArray(had) && Array.isArray(given) ? [...had, ...given] : { ...had, ...given };
    }
  }
  return all;
}

// ../../plugins/night-shift/kit/mixin.ts
import { defineMixin, handler as handler3 } from "@flow-state-dev/core";
import { z as z4 } from "zod";
var answer = z4.object({ said: z4.string() });
function listInWords(list) {
  if (list.jobs.length === 0) return "There are no jobs on the list.";
  return [
    list.startedAt === null ? "The jobs haven't been started." : "The jobs have been started.",
    ...list.jobs.map((job2) => {
      const state = job2.settled ? "marked done by the user" : job2.signed !== null ? `signed off as ${job2.signed.as}: ${job2.signed.line}` : job2.ending !== null ? `finished (${job2.ending.how}, ${wordCount(job2.ending.said)} words), not signed off` : job2.taskId !== null ? "still open" : "not handed over";
      return `- ${job2.toName}, task ${job2.taskId ?? "none"}, ${state}. The job: ${JSON.stringify(job2.text)}`;
    })
  ].join("\n");
}
var readJobList = handler3({
  name: "readJobList",
  description: "Read the jobs on the user's job list: what was wanted, who has it, its task's id, where it stands and how many words the answer has.",
  inputSchema: z4.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => ({ said: listInWords(readList(ctx)) })
});
var signOffJob = handler3({
  name: "signOffJob",
  description: "Sign off one job on the list once its task has ended. Say whether the job the user asked for is done, blocked, or needs the user, with one line for the list and the words of the answer that show it.",
  inputSchema: z4.object({
    task: z4.string().describe("The id of the task that ended."),
    as: z4.enum(["done", "blocked", "needs"]).describe("done: the answer holds what was asked for. blocked: it doesn't, and says why not. needs: the user has to answer one question before it can go on."),
    line: z4.string().describe(`One plain line for the list, at most ${LONGEST.line} characters: the result, what stopped it, or the question to the user.`),
    quote: z4.string().describe(`The words of the answer that show it, copied exactly from the teammate's answer: one passage of at most ${LONGEST.quote} characters. Empty when the task failed.`)
  }),
  outputSchema: answer,
  resources,
  execute: async (input, ctx) => {
    const { refused } = await editList(ctx, { do: "sign", taskId: input.task, as: input.as, line: input.line, quote: input.quote });
    return { said: refused === void 0 ? "It's on the list." : `Not signed. ${refused}` };
  }
});
var mixin = defineMixin({
  name: "nightShift",
  resources,
  presets: { tools: { tools: [readJobList, signOffJob] }, default: ["tools"] }
});

// ../../plugins/night-shift/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "night-shift",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) => fills(
    { [WORKFORCE.slots.uses]: [mixin], [WORKFORCE.slots.taskSettled]: [hearEnding] },
    mainScreen(input, {
      slug: "night-shift",
      title: "Job List",
      icon: "clock",
      waiting: "night-shift/waiting",
      page: ui("list-page.tsx"),
      fallback: { sheet: ui("list-sheet.tsx"), row: ui("launch.tsx") }
    }),
    // The page's count is kept on the server, which doesn't hear a question a teammate puts midway. This line is drawn only while one waits.
    hasPages(input) ? { [MAIN_SCREEN_SLOTS.sectionItems]: { "workers/night-shift": { entry: ui("waits.tsx") } } } : {}
  ),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
