/**
 * Goal check for FIX-2174: a workforce worker's conversation keeps answering
 * past the model's context limit, whether its turns are many or large, still
 * uses what was decided at the start, and can be compacted on request with
 * instructions, while every stored item stays as it was.
 *
 * Three legs, each its own conversation with the built-in `agent` worker flow
 * served as it ships (`host.mts`, its own process), on real models:
 * - `budget`: a decision in turn 1, then turns that each paste a generated
 *   document of about 25,000 tokens, on a large-window model;
 * - `overflow`: the same with smaller documents on a model whose window
 *   (40,960 tokens) is under workforce's 100,000-token budget, so the
 *   provider's own context-length error comes before any budget fold;
 * - `manual`: a fact said once in passing inside small talk, then the
 *   worker's `compact` action with instructions to keep it.
 * The host records; this file draws the inputs and grades. The signals, the
 * anti-game and the control are in goal.md.
 *
 * Built on the goal DSL: setup serves the chosen conversations, side by side
 * in each run; each conversation is a leg that grades its own records. Tags:
 * `answer` and `originals` on every leg, `budget:fold`, `budget:beside`,
 * `overflow:recovers` and `manual:compacts`, and `setup`.
 *
 * Run:     pnpm tsx goals/history-window/keeps-going-past-the-context-limit/run.mts
 * Legs:    GOAL_LEGS=budget,overflow,manual (default: all); GOAL_RUNS (default 3)
 * Control: GOAL_COMMIT=<sha> serves that commit, from its own tree and install
 */
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTEXT_LENGTH_PATTERN } from "@flow-state-dev/core/internal";
import { REPO_ROOT, RUN_STAMP, gatewayModel, goalModel, goalTmpDir, intentFreeEnv, keysServing, loadFixture } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { checkoutFor } from "../../lib/checkout.mts";
import { onClosed } from "../../lib/server.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TREE = join(HERE, "fixtures", "workforce");
const SCRATCH = goalTmpDir("keeps-going-past-the-context-limit");
const WIDE = gatewayModel(goalModel());
/** Pinned: its window (40,960 tokens) is under the 100,000-token budget, so it overflows first. Not `GOAL_MODEL`. */
const NARROW = "vercel:alibaba/qwen-3-30b";
const RUNS = Number(process.env.GOAL_RUNS ?? 3);
const LEGS = ["budget", "overflow", "manual"] as const;
type Leg = (typeof LEGS)[number];
const legs = new Set((process.env.GOAL_LEGS ?? LEGS.join(",")).split(",").map((s) => s.trim()).filter(Boolean));
/** Characters per document: about 25,000 tokens by the budget's estimate (3.5 characters a token) on the wide model; about 8,000 on the narrow one. */
const DOC_CHARS: Record<"budget" | "overflow", number> = { budget: 87_500, overflow: 28_000 };
const BUDGET_DOCS = 6;
const OVERFLOW_DOCS_MAX = 10;
const FILLERS = 6;
/** A tokens fold must run before this turn: the turn trigger can't fire before turn 38 of a 50-turn window. */
const TOKENS_FOLD_BY = 10;
/** What a compact's or an overflow's summary reaches the model wrapped in. */
const SUMMARY_TAG = "<earlier-conversation>";
const ANSWER_BLOCK = /^agent-answer/;
const SUMMARY_BLOCK = "earlier-turns";
/** What the control must fail, by name: each leg's own signal. */
const CONTROL_MUST_FAIL: Record<Leg, string> = { budget: "fold", overflow: "recovers", manual: "compacts" };

const say = (s: string) => console.error(`[past-the-limit ${new Date().toISOString().slice(11, 19)}] ${s}`);
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 500);
const pick = <T,>(list: readonly T[]): T => list[randomInt(list.length)]!;
const shuffled = <T,>(list: readonly T[]): T[] => [...list].map((v) => [randomInt(1_000_000), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

const draws = loadFixture<{ colours: string[]; animals: string[]; numbers: number[]; places: string[]; fillers: string[]; words: string[] }>(import.meta.url, "draws.json");

/** A document of plain prose about `chars` long, drawn now: no names, codes or numbers in it. */
function document(chars: number): string {
  const out: string[] = [];
  let length = 0;
  while (length < chars) {
    const words = Array.from({ length: 8 + randomInt(10) }, () => pick(draws.words));
    const sentence = `${words.join(" ")}.`;
    out.push(sentence.charAt(0).toUpperCase() + sentence.slice(1));
    length += sentence.length + 1;
    if (randomInt(6) === 0) out.push("\n\n");
  }
  return out.join(" ");
}

type Step = { kind: "turn"; message: string; untilOverflow?: boolean } | { kind: "compact"; instructions: string };
/** A leg's draw; `rawSteps` are the steps whose turns carry the decision or the fact as said. */
type Draw = { code: string; words: string[]; turn1: string; fact?: string; rawSteps: number[]; leg: Leg; worker: string; steps: Step[] };

function draw(leg: Leg): Draw {
  const colour = pick(draws.colours);
  const animal = pick(draws.animals);
  const number = String(pick(draws.numbers));
  const code = `${colour} ${animal} ${number}`;
  const turn1 = `For context, the team agreed the release codename is "${code}". Just reply OK.`;
  const question = "What release codename did we agree on in my first message? Reply with just the codename.";
  if (leg === "manual") {
    const locker = String(1000 + randomInt(9000));
    const place = pick(draws.places);
    const fillers = shuffled(draws.fillers).slice(0, FILLERS);
    const at = 1 + randomInt(FILLERS - 2);
    const turns = fillers.map((f, i) => (i === at ? `Unrelated: the courier left the spare keys in locker ${locker} by ${place}, no need to reply about that. ${f}` : f));
    return {
      code, words: [colour, animal, number], turn1, fact: locker, rawSteps: [1, at + 2], leg, worker: "desk.wide",
      steps: [
        { kind: "turn", message: turn1 },
        ...turns.map((message) => ({ kind: "turn" as const, message })),
        { kind: "compact", instructions: "Keep the release decision from my first message, and where I said the spare keys were left." },
        { kind: "turn", message: "Two things: what release codename did we agree on in my first message, and which locker are the spare keys in? Reply with just the codename and the locker number." }
      ]
    };
  }
  const count = leg === "budget" ? BUDGET_DOCS : OVERFLOW_DOCS_MAX;
  return {
    code, words: [colour, animal, number], turn1, rawSteps: [1], leg, worker: leg === "budget" ? "desk.wide" : "desk.narrow",
    steps: [
      { kind: "turn", message: turn1 },
      ...Array.from({ length: count }, (_, i) => ({
        kind: "turn" as const,
        untilOverflow: leg === "overflow",
        message: `Here is archive document ${i + 1}; no action needed. Acknowledge it in one short sentence.\n\n${document(DOC_CHARS[leg])}`
      })),
      { kind: "turn", message: question }
    ]
  };
}

type Call = { block: string; model: string; step: number; start: number; end?: number; error?: { name?: string; message: string; statusCode?: number }; messages: Array<{ role: string; text: string }> };
type StepRecord = {
  step: number; kind: "turn" | "compact"; requestId?: string; status?: string; error?: { code?: string; message?: string } | null; answer?: string | null;
  refused?: { status: number | null; body: unknown }; toolItems?: number;
  summary: { folds: number; foldsBy: Record<string, number> | null; throughRequestId: string | null; summaryChars: number | null } | null;
  itemsChanged: Array<{ key: string; gone: boolean }>; itemsStored: number;
};
type Record_ = { sessionId: string; steps: StepRecord[]; calls: Call[]; resources: string[] };

/** Run the host in `root`'s goals for one leg's draw, and read its record. */
async function runHost(root: string, scratch: string, d: Draw): Promise<Record_ | { setup: string }> {
  let dir = HERE;
  if (root !== REPO_ROOT) {
    dir = join(root, "goals", relative(join(REPO_ROOT, "goals"), HERE));
    mkdirSync(dir, { recursive: true });
    cpSync(join(HERE, "host.mts"), join(dir, "host.mts"));
  }
  mkdirSync(scratch, { recursive: true });
  // A file, not the environment: the documents pass the size an environment can hold.
  const planFile = join(scratch, "plan.json");
  writeFileSync(planFile, JSON.stringify({ worker: d.worker, steps: d.steps }));
  const child = spawn(join(root, "node_modules", ".bin", "tsx"), [join(dir, "host.mts")], {
    // The checkout's root: the model resolver finds the gateway package from the app's root.
    cwd: root,
    env: intentFreeEnv(process.env, {
      GOAL_PLAN: planFile,
      GOAL_MODELS: JSON.stringify({ "goal/wide": WIDE, "goal/narrow": NARROW }),
      GOAL_TREE: TREE,
      GOAL_SCRATCH: scratch
    }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (err += String(chunk)));
  const code = await new Promise<number | null>((resolve) => onClosed(child, resolve));
  const line = out.split("\n").find((l) => l.startsWith("__GOAL__"));
  if (line === undefined) return { setup: `the host printed no result (exit ${code}): ${(err || out).slice(-1500)}` };
  const reported = JSON.parse(line.slice("__GOAL__".length)) as { record?: string; setup?: string };
  if (reported.record === undefined) return { setup: reported.setup ?? "the host reported nothing" };
  return JSON.parse(readFileSync(reported.record, "utf8")) as Record_;
}

const spoken = (call: Call) => call.messages.filter((m) => m.role !== "system");
/** The plan steps whose turns a call read as conversation: each of its user messages, matched to the step that sent it. */
const turnsRead = (call: Call, d: Draw): number[] =>
  d.steps.flatMap((s, i) => (s.kind === "turn" && call.messages.some((m) => m.role === "user" && m.text.includes(s.message)) ? [i + 1] : []));
/** A call's system messages, the summary block cut out of each, and its tool results: what reaches the model other than the summary and the turns. */
const outsideSummary = (call: Call): string[] =>
  call.messages.filter((m) => m.role === "system" || m.role === "tool").map((m) => m.text.replace(/<earlier-conversation>[\s\S]*<\/earlier-conversation>/, ""));
const holds = (call: Call, needle: string) => spoken(call).some((m) => m.text.toLowerCase().includes(needle.toLowerCase()));
const answersIn = (rec: Record_, step: number) => rec.calls.filter((c) => c.step === step && ANSWER_BLOCK.test(c.block)).sort((a, b) => a.start - b.start);
const turnsOf = (rec: Record_) => rec.steps.filter((s) => s.kind === "turn");

type Served = { run: number; d: Draw; rec: Record_ | { setup: string } };

/**
 * One conversation's records, graded: the signals every leg shares, then the
 * leg's own (`own`), and under GOAL_COMMIT, whether the leg's own signal failed.
 */
async function grade(
  leg: Leg,
  { served, checkout }: { served: Map<Leg, Served[]>; checkout: { describe: string } },
  ctx: LegContext,
  own: (args: { tag: string; d: Draw; rec: Record_; turns: Record_["steps"]; summary: Record_["steps"][number]["summary"] | undefined; note: string[]; fail: LegContext["fail"]; over: LegContext["over"] }) => void,
): Promise<void> {
  const notes: string[] = [];
  let ownFailed = false;
  const fail: LegContext["fail"] = (tag, detail) => {
    if (tag === CONTROL_MUST_FAIL[leg]) ownFailed = true;
    return ctx.fail(tag, detail);
  };
  const over = ctx.over;
  for (const { run, d, rec } of served.get(leg) ?? []) {
    const tag = `${d.leg} run ${run}`;
    if ("setup" in rec) {
      fail("setup", `${tag}: ${rec.setup}`);
      continue;
    }
    const turns = over(`${tag} · the turns`, turnsOf(rec));
    const last = turns.at(-1)!;
    const lastAnswers = over(`${tag} · the last turn's answer calls`, answersIn(rec, last.step));

    // answer — the last reply names the decision (and the kept fact) while the model's input holds neither raw.
    const answer = last.answer ?? "";
    const wanted = [...d.words, ...(d.fact === undefined ? [] : [d.fact])];
    const missing = wanted.filter((w) => !answer.toLowerCase().includes(w.toLowerCase()));
    if (last.status !== "completed" || missing.length > 0) {
      fail("answer", `${tag}: the last reply (${last.status}) lacks ${missing.join(", ") || "nothing"}: ${show(answer || last.error)}`);
    }
    const raw = [...new Set(lastAnswers.flatMap((c) => turnsRead(c, d).filter((step) => d.rawSteps.includes(step))))];
    if (raw.length > 0) fail("answer", `${tag}: the last turn's model input still holds turn ${raw.join(", ")}, which said the decision or the fact`);
    const elsewhere = lastAnswers.filter((c) => outsideSummary(c).some((text) => [d.words[1]!, ...(d.fact === undefined ? [] : [d.fact])].some((w) => text.toLowerCase().includes(w))));
    if (elsewhere.length > 0) fail("answer", `${tag}: the decision or the fact reached the last turn's model in a system message or tool result outside the summary (a standing rule?), so the reply can't be credited to the summary`);

    // originals — no stored item changed or went away; one summary resource.
    const changed = rec.steps.flatMap((s) => s.itemsChanged.map((c) => `${c.key}${c.gone ? " (gone)" : ""} at step ${s.step}`));
    over(`${tag} · the stored items`, rec.steps.filter((s) => s.itemsStored > 0));
    if (changed.length > 0) fail("originals", `${tag}: stored items changed: ${show(changed)}`);
    const summaries = rec.resources.filter((key) => /summar/i.test(key));
    if (summaries.length !== 1) fail("originals", `${tag}: wanted one summary resource on the session, read ${show(rec.resources)}`);

    const summary = rec.steps.at(-1)?.summary;
    const note = [`${tag}: "${d.code}"${d.fact ? ` + locker ${d.fact}` : ""} → ${show(answer.slice(0, 120))}`, `foldsBy ${show(summary?.foldsBy ?? summary)}`];
    own({ tag, d, rec, turns, summary, note, fail, over });
    notes.push(note.join("; "));
    say(note.join("; "));
  }
  if (process.env.GOAL_COMMIT) {
    const name = `${leg}:${CONTROL_MUST_FAIL[leg]}`;
    if (ownFailed) say(`control GOAL_COMMIT=${process.env.GOAL_COMMIT}: ${name} failed, as it must`);
    else fail("control", `GOAL_COMMIT=${process.env.GOAL_COMMIT}: ${name} did NOT fail, so the check can't see what this change adds`);
  }
  ctx.evidence(`${checkout.describe}; wide ${WIDE}, narrow ${NARROW}:\n${notes.join("\n")}`);
}

await goal("history-window › it keeps going past the context limit", { model: WIDE, issue: "FIX-2174" })
  .setup(async () => {
    for (const model of [WIDE, NARROW]) {
      if (!keysServing(model).some((k) => (process.env[k] ?? "") !== "")) {
        throw new Error(`blocked: no key here serves ${model}; none of ${keysServing(model).join(", ")} is set`);
      }
    }
    const checkout = checkoutFor(process.env.GOAL_COMMIT, "workers");
    say(`serving ${checkout.describe}; wide ${WIDE}; narrow ${NARROW}; legs ${[...legs].join(", ")}; runs ${RUNS}`);
    const served = new Map<Leg, Served[]>();
    for (let run = 1; run <= RUNS; run += 1) {
      const chosen = LEGS.filter((leg) => legs.has(leg));
      const drawn = chosen.map(draw);
      // The legs are separate conversations on separate hosts: run side by side.
      const records = await Promise.all(drawn.map((d) => runHost(checkout.root, join(SCRATCH, `${RUN_STAMP}-${run}-${d.leg}`), d)));
      for (const [i, d] of drawn.entries()) served.set(d.leg, [...(served.get(d.leg) ?? []), { run, d, rec: records[i]! }]);
    }
    return { served, checkout };
  })
  .leg("budget", "turns that each paste a large document fold on the token budget, the answer starting beside the fold, and still use turn 1's decision", (ctx) =>
    grade("budget", ctx, ctx, ({ tag, d, rec, turns, summary, note, fail, over }) => {
      // fold — a tokens fold before turn 10, no failed turn, and no turn-1 message in the answer's input after it.
      const failed = turns.filter((s) => s.status !== "completed");
      if (failed.length > 0) fail("fold", `${tag}: turns failed: ${show(failed.map((s) => [s.step, s.error?.code]))}`);
      const foldStep = rec.steps.find((s) => (s.summary?.foldsBy?.tokens ?? 0) > 0)?.step;
      if (foldStep === undefined || foldStep >= TOKENS_FOLD_BY) {
        fail("fold", `${tag}: no fold with reason tokens before turn ${TOKENS_FOLD_BY} (first at ${foldStep ?? "none"}; last foldsBy ${show(summary)})`);
      } else {
        const after = over(`${tag} · the answer calls after the tokens fold`, rec.calls.filter((c) => c.step > foldStep && ANSWER_BLOCK.test(c.block)));
        const leaked = after.filter((c) => holds(c, d.turn1));
        if (leaked.length > 0) fail("fold", `${tag}: turn 1 still reached the answer model after the tokens fold, in steps ${show(leaked.map((c) => c.step))}`);
        // beside — in each folding turn, the answer's first model call starts before the fold's summary call ends.
        const folding = over(`${tag} · the folding turns`, [...new Set(rec.calls.filter((c) => c.block === SUMMARY_BLOCK).map((c) => c.step))]);
        for (const step of folding) {
          const first = answersIn(rec, step)[0];
          const fold = rec.calls.filter((c) => c.step === step && c.block === SUMMARY_BLOCK);
          const foldEnd = Math.max(...fold.map((c) => c.end ?? Number.POSITIVE_INFINITY));
          if (first === undefined || first.start >= foldEnd) {
            fail("beside", `${tag}: in turn ${step} the answer's first model call started ${first === undefined ? "never" : `${first.start - foldEnd} ms after`} the fold's summary call ended`);
          }
          note.push(`turn ${step}: answer started ${foldEnd - (first?.start ?? 0)} ms before the fold ended`);
        }
        note.push(`tokens fold at turn ${foldStep}; ${after.length} answer calls after it, none with turn 1`);
      }
    }),
  )
  .leg("overflow", "on a model whose window is under the budget, the provider's context-length error folds and retries the turn once", (ctx) =>
    grade("overflow", ctx, ctx, ({ tag, d, rec, turns, summary, note, fail }) => {
      // recovers — one answer call ended in the provider's context-length error, one retry, an answer, and the retry read the summary, not turn 1.
      const hit = turns.filter((s) => s.status !== "completed" || answersIn(rec, s.step).some((c) => c.error !== undefined));
      const at = hit[0];
      if (at === undefined) {
        fail("recovers", `${tag}: no turn overflowed in ${turns.length} turns (last foldsBy ${show(summary)})`);
      } else if (at.status !== "completed") {
        fail("recovers", `${tag}: the turn at step ${at.step} ended ${at.status} with ${show(at.error)}`);
      } else {
        const calls = answersIn(rec, at.step);
        const errored = calls.filter((c) => c.error !== undefined);
        const provider = errored[0]?.error;
        if (errored.length !== 1 || calls[0]?.error === undefined || provider === undefined || !CONTEXT_LENGTH_PATTERN.test(provider.message)) {
          fail("recovers", `${tag}: wanted the turn's first answer call, and only it, to end in the provider's context-length error; read ${show(calls.map((c) => c.error?.message.slice(0, 160) ?? "ok"))}`);
        }
        if (calls.length !== 2) fail("recovers", `${tag}: wanted exactly one retry after the overflow; the turn made ${calls.length} answer calls`);
        if ((at.answer ?? "") === "") fail("recovers", `${tag}: the recovered turn settled with no answer`);
        if ((at.toolItems ?? 0) > 0) fail("recovers", `${tag}: a tool ran in the overflowing turn (${at.toolItems} tool items)`);
        const retry = calls[1];
        if (retry !== undefined && (!retry.messages.some((m) => m.text.includes(SUMMARY_TAG)) || holds(retry, d.turn1))) {
          fail("recovers", `${tag}: the retry's input ${retry.messages.some((m) => m.text.includes(SUMMARY_TAG)) ? "still held turn 1" : "held no summary"}`);
        }
        if ((at.summary?.foldsBy?.overflow ?? 0) < 1) fail("recovers", `${tag}: no fold with reason overflow after the turn: ${show(at.summary)}`);
        note.push(`overflow at turn ${at.step}: "${provider?.message.slice(0, 90)}" (${provider?.statusCode}); ${calls.length - 1} retry; ${at.toolItems} tool items`);
      }
      const later = turns.filter((s) => s.step !== at?.step && s.status !== "completed");
      if (later.length > 0) fail("recovers", `${tag}: other turns failed: ${show(later.map((s) => [s.step, s.error?.code]))}`);
    }),
  )
  .leg("manual", "the compact action folds with the instructions given, keeping a fact said once in passing", (ctx) =>
    grade("manual", ctx, ctx, ({ tag, rec, note, fail }) => {
      // compacts — the compact action ran a fold with reason manual.
      const compact = rec.steps.find((s) => s.kind === "compact");
      if (compact === undefined || compact.status !== "completed" || (compact.summary?.foldsBy?.manual ?? 0) < 1) {
        fail("compacts", `${tag}: no fold with reason manual from the compact action: ${show(compact?.refused ?? compact?.error ?? compact?.summary ?? compact)}`);
      }
      note.push(`compact ${compact?.status ?? "refused"}`);
    }),
  )
  .run();
