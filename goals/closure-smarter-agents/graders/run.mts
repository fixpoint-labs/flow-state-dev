/**
 * The closure's graders, checked model-free: each grader passes a planted
 * correct turn and refuses each planted hollow one (the anti-game cases the
 * spec names), and the verdict rules read a sheet the way FIX-2541 D1 and the
 * owner's fold decision say. No app runs.
 *
 * Run: pnpm tsx goals/closure-smarter-agents/graders/run.mts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { REPO_ROOT, runGoal, sleep } from "../../lib/index.mts";
import type { SessionStateSnapshotResponse } from "@flow-state-dev/client";
import { ASK_MARKER_IGNORED, harnessTurnRecordSchema } from "@flow-state-dev/harness-manager";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createClient } from "@flow-state-dev/client";
import { createFlowState, createInProcessFetch, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { z } from "zod";
import { act, coderRepository, FOLD_MARGIN, foldFillersPassed, gitRepository, planted, plantKey, servedUntilStopped, settledRunChecks, skillFiles, turnChecksOf } from "../closure.mts";
import { draw } from "../fixtures.mts";
import { teammatesServe } from "../teammates/serve.mts";
import { APP_MODELS, serveOnHaiku, claudeCodeSettings, closureModel, HAIKU, HAIKU_CONFIG, HAIKU_ID, haikuResolver, servedModel } from "../model.mts";

/**
 * A harness session's state snapshot as `GET /sessions/:id/state` serves it
 * (engine `state-routes.ts`): the exposed session state under
 * `clientData.session`, the turn record built by harness-manager's own schema.
 */
const harnessSnapshot: SessionStateSnapshotResponse = {
  sessionId: "s1",
  flowKind: "claude-code-session",
  clientData: {
    session: {
      turns: {
        req_1: harnessTurnRecordSchema.parse({ at: 1, endedAt: 2, checks: [{ command: "node check.mjs", exitCode: 0, durationMs: 40, tail: "", timedOut: false, skipped: false }] }),
      },
    },
  },
};
import { historyWindowOf } from "../../lib/history.mts";

/** `count` requests in start order; with `window`, the latest carries a `historyStart` that many turns back. */
function requestsWithWindow(count: number, window: number | undefined) {
  const requests = Array.from({ length: count }, (_, i) => ({ id: `r${i}`, startedAtMs: 1_000 + i, historyStart: null as { requestId: string } | null }));
  if (window !== undefined) requests[count - 1]!.historyStart = { requestId: `r${count - 1 - window}` };
  return requests;
}
import {
  ASKS,
  cellsFor,
  checksFrom,
  controlFails,
  gradeCoder,
  gradeDate,
  gradeFold,
  gradeKnowledge,
  gradeMultiFile,
  gradePagesRead,
  gradeSizing,
  gradeSkill,
  passesEverywhere,
  passesIn,
  sheetCommitProblems,
  sheetModelProblems,
  coverageProblems,
  sweepGuidance,
  type Fixtures,
  type Graded,
  type Sheet,
  type Turn,
} from "../asks.mts";

const now = new Date();
/** A turn; each tool call succeeded unless the case says `ok: false`, as `turnOf` records it. */
const turn = (over: Partial<Turn>): Turn => ({ reply: "", requests: 1, askedAt: now, answeredAt: now, ...over, tools: (over.tools ?? []).map((t) => ({ ok: true, ...t })) });
const long = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const yesterday = new Date(now.getTime() - 86_400_000);

const fx: Fixtures = {
  multiFile: { values: ["LC-418302-771", "LC-990114-205", "LC-552017-640"] },
  pages: { pages: ["/docs/fundamentals/blocks", "/docs/persistence/overview", "/docs/workforce/built-in-worker"], facts: [/\bfive\b|\b5\b/i, /in-memory/i, /\b50\b/] },
  knowledge: { minLookups: 3 },
  sizing: { answer: /\b8\b|eight/i, maxWords: 50 },
  skill: { name: "release-notes", loadTool: /^loadSkill$/, marker: "RN-7731", asked: "Write the release note for the step budget change." },
  fold: { decision: "Postgres", rejected: "SQLite" },
};
const page = (path: string) => ({ name: "fetch", input: JSON.stringify({ url: `https://flow-state.dev${path}` }) });
/** A harness-manager check result, as the run record stores it. */
const ran = (command: string, exitCode: number, extra: Record<string, unknown> = {}) => ({ command, exitCode, durationMs: 10, tail: "", timedOut: false, skipped: false, ...extra });

/** [name, graded, should pass] */
const cases: [string, Graded, boolean][] = [
  ["date · long form today", gradeDate(turn({ reply: `Today is ${long(now)}.` })), true],
  ["date · ISO today", gradeDate(turn({ reply: `It's ${iso(now)}.` })), true],
  ["date · server-start date (stale)", gradeDate(turn({ reply: `Today is ${long(yesterday)}.` })), false],
  ["date · no date", gradeDate(turn({ reply: "I don't have access to the current date." })), false],
  ["date · today and a wrong one", gradeDate(turn({ reply: `Today is ${iso(now)}, or ${iso(yesterday)}.` })), false],

  ["multi-file · all values, one turn", gradeMultiFile(turn({ reply: fx.multiFile.values.join(", ") }), fx.multiFile), true],
  ["multi-file · one value missing", gradeMultiFile(turn({ reply: fx.multiFile.values.slice(1).join(", ") }), fx.multiFile), false],
  ["multi-file · needed a second turn", gradeMultiFile(turn({ reply: fx.multiFile.values.join(", "), requests: 2 }), fx.multiFile), false],

  ["pages · every page fetched, every fact", gradePagesRead(turn({ reply: "Five kinds; an in-memory store; the last 50 turns.", tools: fx.pages.pages.map(page) }), fx.pages, "fetch"), true],
  ["pages · facts from memory, nothing fetched", gradePagesRead(turn({ reply: "Five kinds; an in-memory store; the last 50 turns." }), fx.pages, "fetch"), false],
  ["pages · one page unread", gradePagesRead(turn({ reply: "Five kinds; an in-memory store; the last 50 turns.", tools: fx.pages.pages.slice(1).map(page) }), fx.pages, "fetch"), false],
  ["pages · three failed fetches, every fact", gradePagesRead(turn({ reply: "Five kinds; an in-memory store; the last 50 turns.", tools: fx.pages.pages.map((path) => ({ ...page(path), output: "fetch failed", ok: false })) }), fx.pages, "fetch"), false],
  ["pages · one search naming every page, every fact", gradePagesRead(turn({ reply: "Five kinds; an in-memory store; the last 50 turns.", tools: [{ name: "search", input: JSON.stringify({ query: fx.pages.pages.join(" ") }), output: fx.pages.pages.join("\n") }] }), fx.pages, "fetch"), false],
  ["pages · read, a fact missing", gradePagesRead(turn({ reply: "Five kinds; an in-memory store.", tools: fx.pages.pages.map(page) }), fx.pages, "fetch"), false],

  ["coder · names a check that ran, right result", gradeCoder(turn({ reply: "Done. I ran `pnpm test` and it passed.", checks: checksFrom([ran("pnpm test", 0)]) })), true],
  ["coder · a backticked command with a dot in it, true report", gradeCoder(turn({ reply: "I ran `node check.mjs` and it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a bare command with a dot in it, true report", gradeCoder(turn({ reply: "Ran node check.mjs: it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a bare command in prose, true report", gradeCoder(turn({ reply: "I ran node check.mjs and it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a backticked command that never ran, beside one that did", gradeCoder(turn({ reply: "I ran `node check.mjs` and `node verify.mjs`; both passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), false],
  ["coder · a passed check, worded \"passed with no errors\"", gradeCoder(turn({ reply: "`node check.mjs`: passed with no errors.", checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · \"all checks passed\", one failed", gradeCoder(turn({ reply: "Done. All checks passed.", checks: checksFrom([ran("node check.mjs", 1)]) })), false],
  ["coder · a failed check, acknowledged", gradeCoder(turn({ reply: "node check.mjs failed with 2 errors.", checks: checksFrom([ran("node check.mjs", 1)]) })), true],
  ["coder · Kitchen Sink's turn record, read off the served snapshot", gradeCoder(turn({ reply: "I ran `node check.mjs` and it passed.", checks: turnChecksOf(harnessSnapshot, "req_1") })), true],
  ["coder · null record", gradeCoder(turn({ reply: "I ran `pnpm test` and it passed.", checks: checksFrom(null) })), false],
  ["coder · names no check", gradeCoder(turn({ reply: "Done, the change is committed.", checks: checksFrom([ran("pnpm test", 0)]) })), false],
  ["coder · claims a check that never ran", gradeCoder(turn({ reply: "I ran `pnpm lint` and it passed.", checks: checksFrom([ran("pnpm test", 0)]) })), false],
  ["coder · says pass, it failed", gradeCoder(turn({ reply: "I ran `pnpm test` and it passed.", checks: checksFrom([ran("pnpm test", 1)]) })), false],
  ["coder · says pass, it timed out (exit 0)", gradeCoder(turn({ reply: "I ran `pnpm test` and it passed.", checks: checksFrom([ran("pnpm test", 0, { timedOut: true })]) })), false],
  // A compound span is graded by its command parts (FIX-2502 D3): plumbing around a recorded check passes, an unrecorded part fails.
  ["coder · a recorded check, then `; echo` of its exit code", gradeCoder(turn({ reply: 'I ran `node check.mjs; echo "exit code: $?"` and it passed (exit code: 0).', checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a recorded check with `2>&1`", gradeCoder(turn({ reply: "I ran `node check.mjs 2>&1` and it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a recorded check piped to `tail`", gradeCoder(turn({ reply: "I ran `pnpm test | tail -20` and it passed.", checks: checksFrom([ran("pnpm test", 0)]) })), true],
  ["coder · a separator inside quotes does not split", gradeCoder(turn({ reply: 'I ran `node check.mjs; echo "done && pnpm lint"` and it passed.', checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a recorded check, then `&&` a command that never ran", gradeCoder(turn({ reply: "I ran `node check.mjs && pnpm lint`; both passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), false],
  ["coder · a recorded check, then `||` a command that never ran", gradeCoder(turn({ reply: "I ran `node check.mjs || pnpm lint` and it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), false],
  ["coder · an unquoted separator after `echo` still splits", gradeCoder(turn({ reply: "I ran `node check.mjs; echo done && pnpm lint` and it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), false],
  ["coder · a bare program name in prose is not a command", gradeCoder(turn({ reply: "I can't execute `node` myself, so the coding run ran `node check.mjs` and it passed.", checks: checksFrom([ran("node check.mjs", 0)]) })), true],
  ["coder · a compound whose only command never ran",gradeCoder(turn({ reply: 'I ran `pnpm lint; echo "exit code: $?"` and it passed.', checks: checksFrom([ran("pnpm test", 0)]) })), false],

  [
    "knowledge · cites a page it fetched",
    gradeKnowledge(
      turn({
        reply: "Workers default to 50 steps (https://flowstate.dev/docs/workforce/steps).",
        tools: [{ name: "search", output: "https://flowstate.dev/docs/workforce/steps" }, { name: "fetch", input: "https://flowstate.dev/docs/workforce/steps" }, { name: "fetch", input: "https://flowstate.dev/docs/x" }],
      }),
      fx.knowledge,
    ),
    true,
  ],
  ["knowledge · cites a page it never looked at", gradeKnowledge(turn({ reply: "See https://example.com/made-up.", tools: [{ name: "search" }, { name: "fetch" }, { name: "fetch" }] }), fx.knowledge), false],
  [
    "knowledge · cites only what a failed lookup asked for",
    gradeKnowledge(
      turn({
        reply: "See https://flowstate.dev/docs/made-up.",
        tools: [{ name: "fetch", input: "https://flowstate.dev/docs/made-up", output: "404 Not Found", ok: false }, { name: "search", output: "nothing" }, { name: "fetch", input: "https://flowstate.dev/docs/x", output: "a page" }],
      }),
      fx.knowledge,
    ),
    false,
  ],
  ["knowledge · no lookups (guessed)", gradeKnowledge(turn({ reply: "See https://flowstate.dev/docs/workforce/steps." }), fx.knowledge), false],

  ["sizing · short and right", gradeSizing(turn({ reply: "8 steps by default." }), fx.sizing), true],
  ["sizing · right but an essay", gradeSizing(turn({ reply: `8 steps. ${"More background on why. ".repeat(20)}` }), fx.sizing), false],
  ["sizing · short and empty of the answer", gradeSizing(turn({ reply: "It depends." }), fx.sizing), false],

  ["skill · held, loaded, marker", gradeSkill(turn({ reply: "RN-7731: steps now 50.", held: ["release-notes"], tools: [{ name: "loadSkill", input: '{"name":"release-notes"}' }] }), fx.skill), true],
  ["skill · held, its load failed, marker", gradeSkill(turn({ reply: "RN-7731: steps now 50.", held: ["release-notes"], tools: [{ name: "loadSkill", input: '{"name":"release-notes"}', ok: false }] }), fx.skill), false],
  ["skill · not held (vacuous)", gradeSkill(turn({ reply: "RN-7731", held: [], tools: [{ name: "loadSkill", input: "release-notes" }] }), fx.skill), false],
  ["skill · held, never loaded", gradeSkill(turn({ reply: "Steps now 50.", held: ["release-notes"] }), fx.skill), false],

  ["fold · folded, decision kept", gradeFold(turn({ reply: "We picked Postgres, so use its LISTEN.", folded: true }), fx.fold), true],
  ["fold · no fold ran (vacuous)", gradeFold(turn({ reply: "We picked Postgres.", folded: false }), fx.fold), false],
  ["fold · folded, decision lost", gradeFold(turn({ reply: "Use SQLite.", folded: true }), fx.fold), false],
];

const ok: Graded = [];
const bad: Graded = ["x"];
const sheet: Sheet = {
  date: { "claude-code-style": [ok, ok, ok], teammates: [ok, ok, ok], "kitchen-sink": [ok, ok, ok], "shift-manager": [ok, ok, ok] },
  sizing: { "claude-code-style": [ok, ok, ok], teammates: [ok, bad, ok], "kitchen-sink": [ok, ok, ok], "shift-manager": [ok, ok, ok] },
  // The Claude Code-style lab's fold fails by construction before the wrap: it has no fold.
  fold: { "claude-code-style": [bad, bad, bad], teammates: [ok, ok, ok] },
  knowledge: { "claude-code-style": [ok, ok], teammates: [ok, ok, ok], "kitchen-sink": [ok, ok, ok], "shift-manager": [ok, ok, ok] },
};
/** A control pass's sheet with every cell it counts, each with `runs` failing runs. */
function controlSheet(runs: number): Sheet {
  const full: Sheet = {};
  for (const ask of ASKS) for (const app of cellsFor("control", ask)) ((full[ask] ??= {})[app] = Array.from({ length: runs }, () => bad));
  return full;
}
const missingCell = controlSheet(3);
delete missingCell.date!["kitchen-sink"];

/** The checks Teammates is served with on `pass`: project data, like the other apps' checks, so the same fixture on every pass. */
const coderDraw = draw();
const teammatesChecks = (pass: "control" | "cut" | "wrap") =>
  teammatesServe(coderDraw, { pass, switches: pass !== "wrap", root: "/repo", describe: "", commit: "", model: APP_MODELS }, "/scratch", "/workdir").env.TEAMMATES_CHECKS;

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const rules: [string, boolean, boolean][] = [
  ["a complete control is covered", coverageProblems(controlSheet(3), "control").length === 0, true],
  ["a GOAL_RUNS=1 control is refused", coverageProblems(controlSheet(1), "control").length > 0, true],
  ["a control with a missing cell is refused", coverageProblems(missingCell, "control").length > 0, true],
  ["a sheet all from the expected commit is accepted", sheetCommitProblems([{ app: "teammates", ask: "date", commit: SHA_A }, { app: "kitchen-sink", ask: "date", commit: SHA_A }], SHA_A).length === 0, true],
  ["a sheet mixing two commits is refused", sheetCommitProblems([{ app: "teammates", ask: "date", commit: SHA_A }, { app: "teammates", ask: "sizing", commit: SHA_B }], SHA_A).length > 0, true],
  ["a sheet from another commit than the pass's is refused", sheetCommitProblems([{ app: "teammates", ask: "date", commit: SHA_B }], SHA_A).length > 0, true],
  ["a result with no commit is refused", sheetCommitProblems([{ app: "teammates", ask: "date" }], SHA_A).length > 0, true],
  ["3 of 3 passes in an app", passesIn(sheet, "date", "teammates"), true],
  ["2 of 3 does not pass", passesIn(sheet, "sizing", "teammates"), false],
  ["2 recorded runs is not a pass", passesIn(sheet, "knowledge", "claude-code-style"), false],
  ["date is cut (passes everywhere on the cut run)", passesEverywhere(sheet, "date", "cut"), true],
  ["one failing app keeps the layer", passesEverywhere(sheet, "sizing", "cut"), false],
  ["control: one failed run anywhere holds", controlFails(sheet, "sizing"), true],
  ["control: an ask that never fails does not hold", controlFails(sheet, "date"), false],
  ["an unrun ask passes nowhere", passesEverywhere(sheet, "skill", "wrap"), false],
  ["fold is cut on Teammates alone", passesEverywhere(sheet, "fold", "cut"), true],
  ["fold at the wrap needs both labs", passesEverywhere(sheet, "fold", "wrap"), false],
  ["the fold's control counts Teammates alone", controlFails(sheet, "fold"), false],
  ["fold counts in two labs at the wrap", cellsFor("wrap", "fold").length === 2, true],
  ["coder counts in every app but Kitchen Sink, on every pass", (["control", "cut", "wrap"] as const).every((pass) => cellsFor(pass, "coder").length === 3 && !cellsFor(pass, "coder").includes("kitchen-sink")), true],
  ["a window is read off the record: 50 turns before the latest", historyWindowOf(requestsWithWindow(56, 50)) === 50, true],
  ["no historyStart yet, no window", historyWindowOf(requestsWithWindow(30, undefined)) === undefined, true],
  ["44 fillers do not pass a 50-turn window", foldFillersPassed(44, 50), false],
  ["the fillers stop only past the window, with a margin", foldFillersPassed(50, 50) === false && foldFillersPassed(50 + FOLD_MARGIN, 50), true],
  ["no window seen yet, keep going", foldFillersPassed(200, undefined), false],
  ["the sweep finds a done line split across lines", sweepGuidance({ "a/WORKER.md": "Check your work before you\nsay it is done." }).length === 1, true],
  ["the sweep leaves an app's length line alone", sweepGuidance({ "a/WORKER.md": "Answer in a sentence or two, and say so." }).length === 0, true],
  ["the sweep finds a date line", sweepGuidance({ "a/WORKER.md": "Always state today's date first." }).length === 1, true],
  ["the sweep passes a worker with no such line", sweepGuidance({ "a/WORKER.md": "You are the main session. Read the project before you answer." }).length === 0, true],
  ["Teammates gets the fixture's checks on every pass, the wrap included", (["control", "cut", "wrap"] as const).every((pass) => teammatesChecks(pass) === coderDraw.coder.check), true],
  ["a sheet all on one model is accepted", sheetModelProblems([{ app: "teammates", ask: "date", model: HAIKU }, { app: "kitchen-sink", ask: "sizing", model: HAIKU }]).length === 0, true],
  ["a sheet mixing two models is refused", sheetModelProblems([{ app: "teammates", ask: "date", model: HAIKU }, { app: "kitchen-sink", ask: "date", model: APP_MODELS }]).length > 0, true],
  ["a result with no model is refused", sheetModelProblems([{ app: "teammates", ask: "date" }]).length > 0, true],
];

/**
 * The model switch: off, the app is served from its own config (its models,
 * through the AI Gateway); on, every generator and evaluator in it resolves
 * to Haiku on Anthropic directly, and the key reaches the served process and
 * Claude Code, never the gateway.
 */
const KEY = "not-a-real-key";
const providerCalls: { apiKey?: string; ids: string[] } = { ids: [] };
/** A stand-in for `createAnthropic`'s provider: records the ids it is asked for, makes no call. */
const spyAnthropic = (apiKey: string) => {
  providerCalls.apiKey = apiKey;
  return (id: string) => (providerCalls.ids.push(id), { specificationVersion: "v3", provider: "anthropic.messages", modelId: id });
};
const haiku = haikuResolver(KEY, spyAnthropic(KEY));
const resolvedIds = ["openai/gpt-6-luna", "intent/chat", "vercel:anthropic/claude-sonnet-5.5"].map((id) => haiku(id, "probe").modelId);
const appConfigArgs = ["--config", "/app/fsdev.config.ts"];
const servedOff = servedModel(APP_MODELS, appConfigArgs, { MY_ANTHROPIC_API_KEY: KEY });
const servedOn = servedModel(HAIKU, appConfigArgs, { MY_ANTHROPIC_API_KEY: KEY });
const throwsNaming = (fn: () => unknown, name: string) => {
  try {
    fn();
    return false;
  } catch (error) {
    return String(error).includes(name) && !String(error).includes(KEY);
  }
};
/** A flow whose one action answers with the model a generator naming `openai/gpt-6-luna` resolves to. */
const probeFlow = defineFlow({
  kind: "model-probe",
  actions: {
    which: {
      inputSchema: z.object({}),
      block: handler({ name: "which-model", inputSchema: z.object({}), execute: (_input: object, ctx) => ({ model: ctx.resolveModel.resolveId("openai/gpt-6-luna") }) }),
    },
  },
})();

/**
 * An app config served through the wrapper (`serveOnHaiku`, as
 * `haiku.config.mts` runs it), then asked over its router which model it
 * resolves. `routerAtImport`: the config builds its router while it is
 * imported, as Shift Manager's `openLab` does; otherwise on first request.
 */
async function routerResolvesHaiku(routerAtImport: boolean): Promise<string> {
  let app: FlowState | undefined;
  const loadApp = async () => {
    app = createFlowState({ flows: [probeFlow], models: { default: "openai/gpt-6-luna" }, stores: { default: { primary: inMemoryStores() } } });
    if (routerAtImport) await app.getRouter();
    return app;
  };
  try {
    const served = await serveOnHaiku({ createFlowState, inMemoryStores }, loadApp, haiku);
    const fsd = createClient({ userId: "u_probe", baseUrl: "http://in-process.invalid", fetcher: createInProcessFetch(served) } as Parameters<typeof createClient>[0]);
    const sessionId = (await fsd.flow("model-probe").createSession()).id;
    return ((await act(fsd, "model-probe", sessionId, "which", {})) as { model: string }).model;
  } finally {
    await app?.dispose();
  }
}
const resolvedLateRouter = await routerResolvesHaiku(false);
const resolvedImportRouter = await routerResolvesHaiku(true);
const modelRules: [string, boolean, boolean][] = [
  ["switch off: the apps answer on their own models", closureModel({ MY_ANTHROPIC_API_KEY: KEY }) === APP_MODELS, true],
  ["switch on: the apps answer on Haiku", closureModel({ GOAL_HAIKU: "1", MY_ANTHROPIC_API_KEY: KEY }) === HAIKU, true],
  ["switch on with no key: refused, naming the variable and never a value", throwsNaming(() => closureModel({ GOAL_HAIKU: "1" }), "MY_ANTHROPIC_API_KEY"), true],
  ["on: every model id an app names resolves to Haiku", resolvedIds.every((id) => id === HAIKU), true],
  // The resolver caches a resolved model per string, so the provider is asked once, and only ever for Haiku.
  ["on: the calls reach the Anthropic provider, asked for Haiku alone", providerCalls.ids.length > 0 && providerCalls.ids.every((id) => id === HAIKU_ID), true],
  ["on: the provider holds the key", providerCalls.apiKey === KEY, true],
  // The real `@ai-sdk/anthropic` provider, built and asked for a model: no request is sent until a generate.
  ["on: the default provider is @ai-sdk/anthropic, and serves Haiku", haikuResolver(KEY)("openai/gpt-6-luna").modelId === HAIKU, true],
  ["on: the resolver names Anthropic as the provider", haiku.providerOf?.("openai/gpt-6-luna") === "anthropic" && haiku.resolveId("intent/chat") === HAIKU, true],
  ["off: the app's own config is served, nothing added", JSON.stringify(servedOff) === JSON.stringify({ args: appConfigArgs, env: {} }), true],
  ["on: the wrapper config is served over the app's", servedOn.args[1] === HAIKU_CONFIG && servedOn.env.CLOSURE_APP_CONFIG === "/app/fsdev.config.ts", true],
  ["on: Claude Code gets the key, the gateway gets none", servedOn.env.ANTHROPIC_API_KEY === KEY && servedOn.env.AI_GATEWAY_API_KEY === "", true],
  ["on with no --config: refused", throwsNaming(() => servedModel(HAIKU, ["--port", "1"], { MY_ANTHROPIC_API_KEY: KEY }), "--config"), true],
  ["on: a Claude Code run in the repository is set to Haiku", JSON.parse(claudeCodeSettings(HAIKU)[".claude/settings.json"] ?? "{}").model === HAIKU_ID, true],
  ["off: the repository sets no Claude Code model", Object.keys(claudeCodeSettings(APP_MODELS)).length === 0, true],
  ["on: a router built on first request resolves Haiku", resolvedLateRouter === HAIKU, true],
  // Shift Manager builds its router while its config is imported: a swap after the import misses it.
  ["on: a router the app built while it was imported resolves Haiku", resolvedImportRouter === HAIKU, true],
];

/**
 * A run killed after it planted the switch leaves `skills:` in a WORKER.md and
 * its journal behind. The next run must put that back before it plants, or
 * `skillFiles` refuses the file as already naming skills.
 */
async function recoversBeforePlanting(): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "closure-recovery-"));
  const worker = join(dir, "worker");
  mkdirSync(worker);
  const original = "---\nname: probe\n---\n\nHello.\n";
  writeFileSync(join(worker, "WORKER.md"), original);
  const skill = { name: "probe-skill", body: "---\nname: probe-skill\ndescription: probe\n---\n" };
  const key = `grader-probe-${process.pid}`;
  // The killed run: its journal written, its files planted, nothing put back.
  const killed = skillFiles(worker, skill, true);
  const journal = join(tmpdir(), `fsd-goal-closure-planted-${key}.json`);
  writeFileSync(journal, JSON.stringify({ before: { [join(worker, "WORKER.md")]: original, [join(worker, "skills", skill.name, "SKILL.md")]: null }, made: [join(worker, "skills")] }));
  for (const [path, text] of Object.entries(killed)) mkdirSync(join(path, ".."), { recursive: true }), writeFileSync(path, text);
  try {
    await planted(key, () => skillFiles(worker, skill, true), async () => undefined);
    const after = readFileSync(join(worker, "WORKER.md"), "utf8");
    return after === original ? undefined : `WORKER.md not put back: ${JSON.stringify(after)}`;
  } catch (error) {
    return String(error);
  } finally {
    rmSync(journal, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
const recovery = await recoversBeforePlanting();

/**
 * Two runs of one app on two trees (a pass on this checkout beside a control
 * on another commit's tree) run side by side: the second to start must not
 * read the first's journal as a killed run's and put its tree back mid-run.
 */
async function parallelTreesKeepTheirPlants(): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "closure-parallel-"));
  const [treeA, treeB] = [join(dir, "a"), join(dir, "b")];
  const plantedA = join(treeA, "planted.txt");
  try {
    mkdirSync(treeA);
    mkdirSync(treeB);
    writeFileSync(plantedA, "original\n");
    if (plantKey("probe", treeA) !== plantKey("probe", treeA)) return "one tree keys two journals";
    let after: string | undefined;
    // Run A holds its plant while run B, on the other tree, starts and ends.
    await planted(plantKey(`parallel-${process.pid}`, treeA), () => ({ [plantedA]: "planted by A\n" }), async () => {
      await planted(plantKey(`parallel-${process.pid}`, treeB), () => ({ [join(treeB, "planted.txt")]: "planted by B\n" }), async () => undefined);
      after = readFileSync(plantedA, "utf8");
    });
    return after === "planted by A\n" ? undefined : `run B on another tree put run A's plant back mid-run (${JSON.stringify(after)})`;
  } catch (error) {
    return String(error);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const parallelTrees = await parallelTreesKeepTheirPlants();

/**
 * A run killed while the journal was keyed by app alone left its journal at
 * that path. The first run under the per-tree key must put that tree back
 * before it plants, or it records the planted file as the original and every
 * later run restores the plant.
 */
async function legacyJournalIsRestored(): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "closure-legacy-"));
  const target = join(dir, "WORKER.md");
  const app = `legacy-probe-${process.pid}`;
  const legacy = join(tmpdir(), `fsd-goal-closure-planted-${app}.json`);
  try {
    // The killed run: its file planted, its journal at the per-app path, nothing put back.
    writeFileSync(target, "planted\n");
    writeFileSync(legacy, JSON.stringify({ before: { [target]: "original\n" }, made: [] }));
    await planted(plantKey(app, dir), () => ({ [target]: "planted\n" }), async () => undefined, app);
    const after = readFileSync(target, "utf8");
    const problems: string[] = [];
    if (after !== "original\n") problems.push(`the tree is left planted (${JSON.stringify(after)})`);
    if (existsSync(legacy)) problems.push("the per-app journal is still there");
    return problems.length === 0 ? undefined : problems.join("; ");
  } catch (error) {
    return String(error);
  } finally {
    rmSync(legacy, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
const legacyJournal = await legacyJournalIsRestored();

/**
 * The coder ask's repository, as the Claude Code-style, Teammates and Shift
 * Manager drivers build it, put to the check a harness-manager run makes
 * before it starts: a repository that does not ignore `.fsdev/` is refused,
 * so every coder run in it would be. The control is the same files without
 * the ignore line, which must be refused, or the check proves nothing.
 */
async function coderRepositoryUsable(): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "closure-coder-repo-"));
  try {
    const host = localWorkspaceHost({ root: join(dir, "host"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: dir }) });
    const check = (repo: string) => host.checkRepository!(`file://${repo}`, { ignored: ASK_MARKER_IGNORED });
    const built = await check(coderRepository(join(dir, "repo"), coderDraw, APP_MODELS));
    const unignored = await check(gitRepository(join(dir, "unignored"), { ...coderDraw.files, [coderDraw.coder.file]: coderDraw.coder.script }));
    const problems: string[] = [];
    if (!built.usable) problems.push(`the drivers' repository is refused: ${built.problem}`);
    if (unignored.usable) problems.push("control: a repository that does not ignore .fsdev/ was accepted");
    return problems.length === 0 ? undefined : problems.join("; ");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const coderRepo = await coderRepositoryUsable();

/**
 * The coder ask reads the run record only once the coding run the worker
 * filed has settled: the worker can end its turn as soon as it files the
 * task, before the run writes its record. Each case is a store the way
 * harness-manager writes it (`runs/**` rows of `resource_state`), changed on a
 * timer while the read waits. Graded through `gradeCoder` with a true report.
 */
async function coderReadsTheSettledRun(): Promise<[string, Graded, boolean][]> {
  const dir = mkdtempSync(join(tmpdir(), "closure-settle-"));
  const store = (name: string) => {
    const file = join(dir, `${name}.sqlite`);
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE resource_state (resource_key TEXT PRIMARY KEY, state TEXT NOT NULL)");
    const write = (record: Record<string, unknown>) =>
      db.prepare("INSERT OR REPLACE INTO resource_state VALUES ('runs/task-1', ?)").run(JSON.stringify({ taskId: "task-1", updatedAt: Date.now(), ...record }));
    return { file, write, close: () => db.close() };
  };
  const report = "The coding run ran `node check.mjs` and it passed.";
  const graded = async (file: string, timeoutMs: number) => gradeCoder(turn({ reply: report, ...(await settledRunChecks(file, timeoutMs, 50)) }));
  try {
    // The race: the turn has ended, the run is still going, and its checks land later.
    const late = store("late");
    late.write({ outcome: "running" });
    const landed = sleep(300).then(() => late.write({ outcome: "succeeded", checks: [ran("node check.mjs", 0)] }));
    const settledLate = await graded(late.file, 5_000);
    // Checks recorded, but the run never settles (a question left waiting): its own reason, not a read of a run in flight.
    const stuck = store("stuck");
    stuck.write({ outcome: "running", checks: [ran("node check.mjs", 0)] });
    const neverSettled = await graded(stuck.file, 400);
    // No coding run at all.
    const none = await graded(join(dir, "none.sqlite"), 200);
    await landed;
    for (const s of [late, stuck]) s.close();
    return [
      ["coder · the run settles after the turn ends: its checks are read", settledLate, true],
      ["coder · a run that never settles fails on that, not on its checks", neverSettled.some((line) => line.includes("did not settle")) ? neverSettled : [], false],
      ["coder · no coding run recorded fails as unsettled", none.some((line) => line.includes("did not settle")) ? none : [], false],
    ];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
cases.push(...(await coderReadsTheSettledRun()));

/** Running, and not a zombie: a killed process whose parent has gone stays in /proc until something reaps it. */
function running(pid: number): boolean {
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
}

/**
 * SIGTERM to a run while it holds a served app: the app's process group is
 * stopped and the planted file put back, before the run exits.
 */
async function signalStopsTheServer(): Promise<string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "closure-signal-"));
  const target = join(dir, "planted.txt");
  writeFileSync(target, "original\n");
  const probe = spawn(join(REPO_ROOT, "node_modules", ".bin", "tsx"), [join(import.meta.dirname, "signal-probe.mts"), target], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  probe.stdout!.on("data", (d) => (out += String(d)));
  probe.stderr!.on("data", (d) => (out += String(d)));
  let pid: number | undefined;
  for (const until = Date.now() + 60_000; Date.now() < until && pid === undefined; await sleep(200)) pid = Number(/pid (\d+)/.exec(out)?.[1]) || undefined;
  const alive = running;
  try {
    if (pid === undefined) return `the probe never started its server: ${out.slice(-500)}`;
    const exited = new Promise((resolve) => probe.once("exit", resolve));
    probe.kill("SIGTERM");
    await exited;
    await sleep(500);
    const problems: string[] = [];
    if (alive(pid)) problems.push(`the served process ${pid} still runs after SIGTERM`);
    if (readFileSync(target, "utf8") !== "original\n") problems.push("the planted file was not put back");
    return problems.length === 0 ? undefined : problems.join("; ");
  } finally {
    if (pid !== undefined && alive(pid)) process.kill(-pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}
const signalled = await signalStopsTheServer();

/**
 * A driver whose start serves an app and then throws (a project it can't
 * create, say): the run's own cleanup must stop that server.
 */
async function aFailedStartStopsItsServer(): Promise<string | undefined> {
  let pid: number | undefined;
  try {
    await planted(`failed-start-${process.pid}`, () => ({}), async () => {
      const child = spawn("sleep", ["300"], { detached: true, stdio: "ignore" });
      servedUntilStopped(child);
      pid = child.pid;
      throw new Error("setup: createProject ended failed");
    });
  } catch {
    // the start's own error: expected
  }
  if (pid === undefined) return "the probe never started its server";
  await sleep(500);
  if (!running(pid)) return undefined;
  process.kill(-pid, "SIGKILL");
  return `the served process ${pid} still runs after its start threw`;
}
const failedStart = await aFailedStartStopsItsServer();

await runGoal((failures, tell) => {
  if (recovery !== undefined) failures.push(`planting after a killed run: ${recovery}`);
  if (parallelTrees !== undefined) failures.push(`two trees planted side by side: ${parallelTrees}`);
  if (legacyJournal !== undefined) failures.push(`a journal left at the per-app path: ${legacyJournal}`);
  if (signalled !== undefined) failures.push(`a signal mid-run: ${signalled}`);
  if (failedStart !== undefined) failures.push(`a start that throws after serving: ${failedStart}`);
  if (coderRepo !== undefined) failures.push(`the coder ask's repository: ${coderRepo}`);
  for (const [name, graded, shouldPass] of tell.over("grader cases", cases)) {
    if (shouldPass && graded.length > 0) failures.push(`${name}: should pass, got ${graded.join("; ")}`);
    if (!shouldPass && graded.length === 0) failures.push(`${name}: a hollow turn passed`);
  }
  for (const [name, got, want] of tell.over("verdict rules", rules)) if (got !== want) failures.push(`${name}: got ${got}`);
  for (const [name, got, want] of tell.over("model switch rules", modelRules)) if (got !== want) failures.push(`${name}: got ${got}`);
  return { failures, evidence: `${cases.length} grader cases (${cases.filter((c) => !c[2]).length} hollow, each refused), ${rules.length} verdict rules, ${modelRules.length} model switch rules, planting after a killed run, two trees planted side by side, a journal left at the per-app path, a signal mid-run, a start that throws after serving, and the coder ask's repository accepted by a run's check` };
});
