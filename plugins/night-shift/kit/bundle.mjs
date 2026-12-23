// ../../plugins/night-shift/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/night-shift/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/night-shift/kit/store.ts
import { randomUUID } from "node:crypto";
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";

// ../../plugins/night-shift/ui/rules.ts
var NO_NIGHT = { startedAt: null, jobs: [], version: 0 };
var MOST_JOBS = 8;
var LONGEST = { text: 600, line: 140, said: 12e3, refused: 400 };
var CHECK_MS = 3 * 6e4;
var HAND_OVER_MS = 6e4;
var Refused = class extends Error {
};
var oneLine = (text) => text.trim().replace(/\s+/g, " ");
var cut = (text, most) => text.length > most ? `${text.slice(0, most - 1)}\u2026` : text;
var isOpen = (job2) => job2.taskId !== null && job2.ending === null;
var isHanded = (job2, now) => job2.handedAt !== null && now - job2.handedAt < HAND_OVER_MS;
function changed(night, edit2, fresh) {
  const jobOf = (id2) => {
    const job2 = night.jobs.find((one) => one.id === id2);
    if (job2 === void 0) throw new Refused("That job isn't on the card any more.");
    return job2;
  };
  const put = (job2) => ({ ...night, jobs: night.jobs.map((one) => one.id === job2.id ? job2 : one) });
  switch (edit2.do) {
    case "add": {
      const text = edit2.job.text.trim();
      if (text === "") throw new Refused("Say what should be done.");
      if (text.length > LONGEST.text) throw new Refused(`That's too long for one job. Keep it under ${LONGEST.text} characters.`);
      if (night.jobs.some((one) => one.id === edit2.job.id)) return night;
      if (night.jobs.length >= MOST_JOBS) throw new Refused(`A night holds ${MOST_JOBS} jobs.`);
      if (night.jobs.some((one) => one.to === edit2.job.to && oneLine(one.text).toLowerCase() === oneLine(text).toLowerCase())) throw new Refused(`${edit2.job.toName} already has that job.`);
      return { ...night, jobs: [...night.jobs, { ...edit2.job, text, turn: 0, next: fresh, handedAt: night.startedAt === null ? null : edit2.at, taskId: null, refused: null, ending: null, signed: null }] };
    }
    case "drop": {
      const jobs = night.jobs.filter((one) => one.id !== edit2.id);
      return { startedAt: jobs.length === 0 ? null : night.startedAt, jobs };
    }
    case "start":
      if (night.startedAt !== null) throw new Refused("The night has already started.");
      if (night.jobs.length === 0) throw new Refused("The tray is empty.");
      return { ...night, startedAt: edit2.at, jobs: night.jobs.map((job2) => ({ ...job2, handedAt: edit2.at })) };
    case "hand": {
      const job2 = jobOf(edit2.id);
      if (night.startedAt === null) throw new Refused("The night hasn't started.");
      if (edit2.turn !== job2.turn) throw new Refused("That job has moved on in another window. Read it again first.");
      if (isOpen(job2)) throw new Refused("That job is already under way.");
      if (isHanded(job2, edit2.at)) throw new Refused("That job is just being handed over.");
      return put({ ...job2, handedAt: edit2.at, refused: null });
    }
    case "filed": {
      const job2 = jobOf(edit2.id);
      if (edit2.taskId === job2.taskId) return put({ ...job2, handedAt: null, refused: null });
      if (edit2.turn !== job2.turn + 1) return night;
      return put({ ...job2, turn: edit2.turn, next: fresh, taskId: edit2.taskId, handedAt: null, refused: null, ending: null, signed: null });
    }
    case "refused":
      return put({ ...jobOf(edit2.id), handedAt: null, refused: cut(oneLine(edit2.why), LONGEST.refused) });
    case "clear":
      if (night.jobs.some(isOpen)) throw new Refused("A job is still open. Finish it or call it off first.");
      return NO_NIGHT;
    case "ended": {
      const job2 = night.jobs.find((one) => one.id === edit2.id);
      if (job2 === void 0) return night;
      const heard = { handedAt: null, refused: null, ending: { ...edit2.ending, said: cut(edit2.ending.said, LONGEST.said) }, signed: null };
      if (edit2.taskId === job2.taskId) return put({ ...job2, ...heard });
      return edit2.key === job2.next ? put({ ...job2, ...heard, turn: job2.turn + 1, next: fresh, taskId: edit2.taskId }) : night;
    }
    case "sign": {
      const job2 = night.jobs.find((one) => one.taskId === edit2.taskId);
      if (job2 === void 0) throw new Refused("That task isn't one of tonight's jobs.");
      if (job2.ending === null) throw new Refused("That job hasn't finished yet.");
      if (job2.ending.how !== "completed" && edit2.as === "done") throw new Refused("That task failed, so the job isn't done.");
      const line = oneLine(edit2.line);
      if (line === "") throw new Refused("Say it in one line.");
      if (line.length > LONGEST.line) throw new Refused(`Too long. Keep the line under ${LONGEST.line} characters.`);
      return put({ ...job2, signed: { as: edit2.as, line } });
    }
  }
}
function apply(night, edit2, fresh) {
  const next = changed(night, edit2, fresh);
  return next === night ? night : { ...next, version: night.version + 1 };
}
var wordsOf = (output) => {
  if (typeof output === "string") return output;
  const { answer: answer2, text } = output ?? {};
  const words = answer2 ?? text;
  return typeof words === "string" ? words : "";
};

// ../../plugins/night-shift/kit/store.ts
var id = z.string().min(1).max(80);
var job = z.object({ id, text: z.string(), to: id, toName: z.string().max(80), codeWith: z.string().max(80).nullable() });
var nightSchema = z.object({
  startedAt: z.number().nullable(),
  jobs: z.array(
    job.extend({
      turn: z.number(),
      next: z.string(),
      handedAt: z.number().nullable(),
      taskId: z.string().nullable(),
      refused: z.string().nullable(),
      ending: z.object({ how: z.enum(["completed", "errored", "cancelled"]), said: z.string(), at: z.number() }).nullable(),
      signed: z.object({ as: z.enum(["done", "blocked", "needs"]), line: z.string() }).nullable()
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
  z.object({ do: z.literal("clear") })
]);
var resources = {
  nightShift: defineResource({ scope: "user", flowIsolation: false, stateSchema: nightSchema, default: NO_NIGHT })
};
var refOf = (ctx) => ctx.resources.nightShift;
var readNight = (ctx) => refOf(ctx).state;
async function editNight(ctx, edit2) {
  const fresh = randomUUID();
  return await retryOnConflict(() => updateStateWith(refOf(ctx), (now) => {
    try {
      const night = apply(now, edit2, fresh);
      return { state: night, result: { night } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { night: now, refused: error.message } };
    }
  }));
}

// ../../plugins/night-shift/kit/flow.ts
var editInput = z2.object({ edit: editSchema });
var edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The night after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z2.object({ night: nightSchema, refused: z2.string().optional() }),
  resources,
  execute: async ({ edit: edit2 }, ctx) => await editNight(ctx, edit2.do === "start" || edit2.do === "add" || edit2.do === "hand" ? { ...edit2, at: Date.now() } : edit2)
});
var show = defineView({
  scope: "user",
  description: "Tonight's jobs, and how each one ended.",
  block: handler({ name: "show", inputSchema: z2.object({}), outputSchema: nightSchema, resources, execute: (_input, ctx) => readNight(ctx) })
});
var createFlow = () => defineFlow({ kind: "night-shift", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "night-shift" });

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
    await editNight(ctx, {
      do: "ended",
      id: job2.data.job,
      key: job2.data.key,
      taskId: task.id,
      ending: { how: how.data, said: how.data === "completed" ? wordsOf(notice.output) : notice.error ?? "", at: Date.now() }
    });
  }
});

// ../../plugins/night-shift/kit/mixin.ts
import { defineMixin, handler as handler3 } from "@flow-state-dev/core";
import { z as z4 } from "zod";
var answer = z4.object({ said: z4.string() });
function nightInWords(night) {
  if (night.jobs.length === 0) return "The tray is empty.";
  return [
    night.startedAt === null ? "The night hasn't started." : "The night has started.",
    ...night.jobs.map((job2) => {
      const state = job2.signed !== null ? `signed off as ${job2.signed.as}: ${job2.signed.line}` : job2.ending !== null ? `finished (${job2.ending.how}), not signed off` : job2.taskId !== null ? "still open" : "not handed over";
      return `- ${job2.toName}, task ${job2.taskId ?? "none"}, ${state}. The job: ${JSON.stringify(job2.text)}`;
    })
  ].join("\n");
}
var readNightJobs = handler3({
  name: "readNightJobs",
  description: "Read tonight's jobs on the Night Shift card: what was wanted, who has it, its task's id and where it stands.",
  inputSchema: z4.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => ({ said: nightInWords(readNight(ctx)) })
});
var signOffNightJob = handler3({
  name: "signOffNightJob",
  description: "Sign off one of tonight's jobs once its task has ended. Say whether the job the user asked for is done, blocked, or needs the user, with one line for the morning card.",
  inputSchema: z4.object({
    task: z4.string().describe("The id of the task that ended."),
    as: z4.enum(["done", "blocked", "needs"]).describe("done: the answer holds what was asked for. blocked: it doesn't, and says why not. needs: the user has to answer one question before it can go on."),
    line: z4.string().describe(`One plain line for the card, at most ${LONGEST.line} characters: the result, what stopped it, or the question to the user.`)
  }),
  outputSchema: answer,
  resources,
  execute: async (input, ctx) => {
    const { refused } = await editNight(ctx, { do: "sign", taskId: input.task, as: input.as, line: input.line });
    return { said: refused === void 0 ? "It's on the card." : `Not signed. ${refused}` };
  }
});
var mixin = defineMixin({
  name: "nightShift",
  resources,
  presets: { tools: { tools: [readNightJobs, signOffNightJob] }, default: ["tools"] }
});

// ../../plugins/night-shift/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "night-shift",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.taskSettled]: [hearEnding],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/night-shift": { opens: "night-shift/night", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "night-shift/night": { title: "Night Shift", entry: ui("night-sheet.tsx") } }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
