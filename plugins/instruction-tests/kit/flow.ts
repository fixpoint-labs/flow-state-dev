/** The flow behind the screens: `show` and `run` are what they read. `test` and `resume` write the answers, each kept as it lands, so a test cut off is finished and never started over. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Answer, begin, change, countWords, cut, decide, LONGEST, type Mark, missing, Refused, type Run, type RunEdit, type Ruling, summaryOf, weigh } from "../ui/rules";
import { pickJudge, runnable } from "./models";
import { answering, JUDGING, judging, requestWords } from "./prompts";
import { addRun, call, dropRun, id, keep, keepRun, keptSchema, outcome, readKept, readKeptNow, readRun, readRunNow, resources, runSchema, savedInput, side, versionSchema } from "./store";

const answered = z.object({ kept: keptSchema, refused: z.string().optional() });
type Answered = z.infer<typeof answered>;

/** The record after `make`, or as it is with the reason when it is refused. */
async function changed(ctx: BlockContext, make: () => Promise<unknown>): Promise<Answered> {
  try {
    await make();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { kept: await readKeptNow(ctx), refused: error.message } as Answered;
  }
  return { kept: await readKeptNow(ctx) } as Answered;
}
/** Change a tested change, and its line in the list with it. */
async function editRun(ctx: BlockContext, run: string, edit: RunEdit): Promise<Run | null> {
  const next = await keepRun(ctx, run, (now) => change(now, edit, Date.now()));
  if (next !== null) await keep(ctx, { do: "summary", summary: summaryOf(next) });
  return next;
}
async function editKnownRun(ctx: BlockContext, run: string, edit: RunEdit): Promise<Run> {
  const next = await editRun(ctx, run, edit);
  if (next === null) throw new Refused("That result was deleted.");
  return next;
}

const editInput = z.object({
  edit: z.discriminatedUnion("do", [
    z.object({ do: z.literal("save"), saved: savedInput }),
    z.object({ do: z.literal("remove"), id }),
    z.object({ do: z.literal("stop"), run: id }),
    z.object({ do: z.literal("call"), run: id, test: id, call }),
    z.object({ do: z.literal("outcome"), run: id, outcome }),
    z.object({ do: z.literal("forget"), run: id }),
  ]),
});
const edit = handler({
  name: "instruction-tests-edit",
  inputSchema: editInput,
  outputSchema: answered,
  resources,
  execute: ({ edit }, ctx) =>
    changed(ctx, () => {
      if (edit.do === "save") return keep(ctx, edit);
      if (edit.do === "remove") return keep(ctx, edit);
      if (edit.do === "forget") return dropRun(ctx, edit.run);
      return editKnownRun(ctx, edit.run, edit);
    }),
});

// --- One answer ----------------------------------------------------------------------------

const job = z.object({ run: id, turn: z.number(), test: id, side, n: z.number() });
type AnswerJob = z.infer<typeof job>;
/** `given` is the answer when it was written before and only its judging failed. */
const task = z.object({ job, model: z.string(), system: z.string(), user: z.string(), given: z.string().nullable().default(null) });
const written = z.object({ text: z.string().nullable(), why: z.string().nullable() });
const ruling = z.object({ check: z.number(), met: z.boolean(), quote: z.string(), why: z.string() });
const ruled = z.object({ rulings: z.array(ruling), failure: z.string().nullable() });

const quiet = { client: false, history: false } as const;
const write = generator({
  name: "instruction-tests-answer",
  inputSchema: task,
  model: (input) => input.model,
  prompt: (input) => input.system,
  user: (input) => input.user,
  itemVisibility: quiet,
});
const judge = generator({
  name: "instruction-tests-judge",
  inputSchema: task,
  outputSchema: z.object({ rulings: z.array(ruling) }),
  model: (input) => input.model,
  prompt: (input) => input.system,
  user: (input) => input.user,
  itemVisibility: quiet,
});
/** Why a model gave nothing, in its own words. */
function whyOf(failed: unknown): string {
  const error = (failed as { error?: unknown } | null)?.error ?? failed;
  const message = (error as { message?: unknown } | null)?.message;
  const words = typeof message === "string" && message !== "" ? message : "The model gave no answer.";
  // At a space, so that a link isn't left half there.
  return words.length <= LONGEST.quote ? words : `${cut(words, LONGEST.quote).replace(/\s\S*$/, "")}…`;
}
const writeOrSay = sequencer({ name: "instruction-tests-write", inputSchema: task })
  .step(write)
  .map((text) => (String(text).trim() === "" ? { text: null, why: "The model gave an empty answer." } : { text: String(text) as string | null, why: null as string | null }))
  .rescue([{ block: handler({ name: "instruction-tests-silent", inputSchema: z.any(), outputSchema: written, execute: (failed: unknown) => ({ text: null, why: whyOf(failed) }) }) }]);
const judgeOrNot = sequencer({ name: "instruction-tests-rule", inputSchema: task })
  .step(judge)
  .map(({ rulings }) => ({ rulings, failure: null as string | null }))
  .rescue([{ block: handler({ name: "instruction-tests-no-ruling", inputSchema: z.any(), outputSchema: ruled, execute: (failed: unknown) => ({ rulings: [], failure: whyOf(failed) }) }) }]);

/** The test `given` is an answer of, or `null` once its result was deleted. */
async function testOf(ctx: BlockContext, given: AnswerJob) {
  const run = await readRunNow(ctx, given.run);
  const test = run?.tests.find((one) => one.id === given.test);
  return run === null || test === undefined ? null : { run, test };
}
const land = handler({
  name: "instruction-tests-land",
  inputSchema: ruled.extend({ job, written }),
  resources,
  execute: async ({ job: given, written: { text, why }, rulings, failure }, ctx) => {
    const run = await readRun(ctx, given.run);
    const test = run?.tests.find((one) => one.id === given.test);
    if (test === undefined) return;
    const marks: Mark[] = text === null ? [] : test.checks.map((check, at) => (check.kind === "judged" ? weigh((rulings as Ruling[]).find((one) => one.check === at), text, failure) : decide(check, text)));
    const answer: Answer = { n: given.n, text: text !== null && text.length > LONGEST.answer ? `${text.slice(0, LONGEST.answer)}\n\n[The rest isn't shown. The checks read all of it.]` : text, why, words: text === null ? 0 : countWords(text), marks };
    await editRun(ctx, given.run, { do: "land", test: given.test, side: given.side, answer });
  },
});
/** One answer: written, judged where a check needs it, and kept. */
const answerOne = sequencer({ name: "instruction-tests-one", inputSchema: job })
  .map(async (given, ctx) => {
    const found = await testOf(ctx, given);
    // Stopped: nothing new is written. What was already written is still judged and kept.
    if (found === null || found.run.stopped) return null;
    // Stopped and finished again meanwhile, or written by another window's "Finish it": it isn't paid for twice.
    if (found.run.turn !== given.turn || found.test[given.side].some((one) => one.n === given.n && !one.again)) return null;
    const version = found.run[given.side];
    return { job: given, model: runnable(version.model), system: answering(version), user: requestWords(found.test), given: found.test[given.side].find((one) => one.n === given.n)?.text ?? null };
  })
  .exitIf((input) => input === null)
  .map((input) => input!)
  .parallel({
    asked: sequencer({ name: "instruction-tests-which", inputSchema: task }).map((input) => input),
    // An answer that is already there is only judged.
    wrote: sequencer({ name: "instruction-tests-unwritten", inputSchema: task }).forEach((input: z.infer<typeof task>) => (input.given === null ? [input] : []), writeOrSay),
  })
  .map(({ asked, wrote }: any) => ({ job: asked.job as AnswerJob, written: ((wrote as z.infer<typeof written>[])[0] ?? { text: asked.given, why: null }) as z.infer<typeof written> }))
  .parallel({
    landed: sequencer({ name: "instruction-tests-written", inputSchema: z.any() }).map((input) => input as { job: AnswerJob; written: z.infer<typeof written> }),
    judged: sequencer({ name: "instruction-tests-judged", inputSchema: z.any() }).forEach(
      async (input: { job: AnswerJob; written: z.infer<typeof written> }, ctx) => {
        const found = input.written.text === null ? null : await testOf(ctx, input.job);
        if (found === null || !found.test.checks.some((check) => check.kind === "judged")) return [];
        return [{ job: input.job, model: found.run.judge, system: JUDGING, user: judging(found.test, input.written.text!), given: null }];
      },
      judgeOrNot,
    ),
  })
  .map(({ landed, judged }: any) => ({ ...(landed as { job: AnswerJob; written: z.infer<typeof written> }), ...((judged as z.infer<typeof ruled>[])[0] ?? { rulings: [], failure: null }) }))
  .tap(land)
  .map(() => null);

// --- A whole test --------------------------------------------------------------------------

const started = z.object({ run: id.nullable(), turn: z.number(), refused: z.string().optional() });
/** The answers still owed. Read as stored now: the first round has landed by the second. None once "Finish it" was pressed again elsewhere: that one goes on. */
const owed = async (input: z.infer<typeof started>, ctx: BlockContext) => {
  const run = input.run === null ? null : await readRunNow(ctx, input.run);
  return run === null || run.stopped || run.turn !== input.turn ? [] : missing(run);
};
const round = (name: string) => sequencer({ name: `instruction-tests-${name}`, inputSchema: started }).forEach(owed as never, answerOne, { maxConcurrency: 6 });
const finish = handler({
  name: "instruction-tests-finish",
  inputSchema: started,
  outputSchema: answered,
  resources,
  execute: async ({ refused }, ctx) => ({ kept: await readKeptNow(ctx), ...(refused === undefined ? {} : { refused }) }) as Answered,
});
const testInput = z.object({ id, worker: id, name: z.string().max(200), fixed: z.boolean(), now: versionSchema, changed: versionSchema });
const refusable = async (run: string, make: () => Promise<Run>): Promise<z.infer<typeof started>> => {
  try {
    return { run, turn: (await make()).turn };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { run: null, turn: 0, refused: error.message };
  }
};
const start = handler({
  name: "instruction-tests-start",
  inputSchema: testInput,
  outputSchema: started,
  resources,
  execute: (input, ctx) =>
    refusable(input.id, async () => {
      const saved = readKept(ctx).saved.filter((one) => one.worker === input.worker);
      // The models as the request names them are kept: applying compares them with the teammate's.
      for (const { model } of [input.now, input.changed]) runnable(model);
      const run = begin({ ...input, judge: pickJudge() }, saved, Date.now());
      await addRun(ctx, run, { do: "summary", summary: summaryOf(run) });
      return run;
    }),
});
const resumeInput = z.object({ run: id, more: id.optional() });
const goOn = handler({
  name: "instruction-tests-go-on",
  inputSchema: resumeInput,
  outputSchema: started,
  resources,
  execute: ({ run, more }, ctx) =>
    refusable(run, async () => {
      const found = await readRunNow(ctx, run);
      // Before it counts as running again: a key may have gone since it started.
      for (const version of [found?.now, found?.changed]) if (version !== undefined) runnable(version.model);
      return editKnownRun(ctx, run, { do: "resume", more });
    }),
});
// Two rounds: the second is owed only where the first one's answers differ.
const test = sequencer({ name: "instruction-tests-test", inputSchema: testInput, outputSchema: answered }).step(start).tap(round("first")).tap(round("second")).step(finish);
const resume = sequencer({ name: "instruction-tests-resume", inputSchema: resumeInput, outputSchema: answered }).step(goOn).tap(round("rest")).tap(round("last")).step(finish);

const show = defineView({
  scope: "user",
  description: "The saved requests, and a line for each tested change.",
  block: handler({ name: "instruction-tests-show", inputSchema: z.object({}), outputSchema: keptSchema, resources, execute: (_input, ctx) => readKept(ctx) as never }),
});
const run = defineView({
  scope: "user",
  description: "One tested change with its answers, or null when it was deleted.",
  block: handler({ name: "instruction-tests-run", inputSchema: z.object({ id }), outputSchema: z.object({ run: runSchema.nullable() }), resources, execute: async (input, ctx) => ({ run: await readRun(ctx, input.id) }) as never }),
});

export const createFlow = () =>
  defineFlow({
    kind: "instruction-tests",
    actions: { edit: { inputSchema: editInput, block: edit }, test: { inputSchema: testInput, block: test }, resume: { inputSchema: resumeInput, block: resume } },
    views: { show, run },
  })({ id: "instruction-tests" });
