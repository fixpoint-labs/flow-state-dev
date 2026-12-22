/**
 * Goal check, FIX-2134: every stop for a person is one Inbox item. The closure of epic FIX-2058,
 * run on one `main` commit with every other child merged. See goal.md.
 *
 * Run:      pnpm tsx goals/shift-manager/every-stop-is-one-inbox-item/run.mts
 * The sweep, the children's checks and the gap sweep run beside this, as goal.md says.
 * Legs:     GOAL_LEGS=a,b,c,d,j1,j2,j3,nc (default all; b answers a's stops, so needs a; nc is model-free)
 *           On the goal DSL: legs a, b, c, d and j1 share one Lab, started by the first of them that runs.
 *           A tag a helper names with its leg's own letter keeps it once (`a:six-items`); one it names
 *           otherwise reads under the leg that ran it (`j1:j1b:coder-heard`).
 * Harness:  GOAL_HARNESS=claude-code (default) | stub, the coding run's
 * Controls: GOAL_CONTROL=public-resume | new-attempt | cancel-keeps-item | steer-ignores-mark | default-deadline | no-question-message | wrapper-kill | session-only
 *           (`--list` prints each and what it must fail)
 */
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { probeClaudeCodeAccount } from "@flow-state-dev/claude-code";
import { REPO_ROOT, RUN_STAMP, keysServing, loadFixture } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { buildShiftManagerPages, type ServedShiftManager } from "../../lib/shift-manager.mts";
import { loadShipped } from "../workers-message-each-other/legs.mts";
import { claudeCodeEnv } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { pickWords, REAL_MODEL } from "./cast.mts";
import { CONTROLS } from "./controls.mts";
import { legA, legB, legC, legD, type Context, type Filed } from "./legs.mts";
import { journeyFiles, journeyDeadlines, journeyRestart } from "./journeys.mts";
import { aliceIn, labFiles, serveLab, show, type Serving } from "./world.mts";
import { legNoConversation } from "./no-conversation.mts";

const say = (s: string) => console.error(`[every-stop ${new Date().toISOString().slice(11, 19)}] ${s}`);
/** The sweeper's interval on the walk's Lab: seconds, so "past the sweeper" is seconds. Fakes time, not behaviour. */
const SWEEP_MS = 3_000;

const fixture = loadFixture<{ coding: Context["coding"] }>(import.meta.url);

// ---- D1: every assertion's kind ---------------------------------------------------------------

type Kind = "structural" | "judgment";
/** Each assertion and its kind. A structural FAIL is a finding on any attempt; only a judgment FAIL may be retried. */
export const TAGS: Record<string, Kind> = {
  "a:held-filed": "judgment",
  "j1:filer-files": "judgment",
  "j1:filer-calls": "judgment",
};
const kindOf = (failure: string): Kind => TAGS[failure.split(" — ")[0]!] ?? "structural";

const harness: "claude-code" | "stub" = (process.env.GOAL_HARNESS ?? "claude-code") === "stub" ? "stub" : "claude-code";

// ---- controls: each runs the walk in a child that loads its patches; the Labs it serves
// inherit them, since Shift Manager's command passes the environment on.

let declared = goal("shift-manager › every stop is one Inbox item", { model: REAL_MODEL, issue: "FIX-2134" });
for (const [name, control] of Object.entries(CONTROLS)) {
  // A journey tag (`j1b:`) reads under the leg that runs it.
  const under = (tag: string) => (control.legs.some((leg) => tag.startsWith(`${leg}:`)) ? tag : `${control.legs[0]}:${tag}`);
  declared = declared.control(name, { patches: control.patches, mustFail: control.mustFail.map(under), alsoRed: control.alsoRed?.map(under), legs: control.legs });
}

/** What a leg runs on: the held-out words and pages every model leg shares. */
type Prepared = { pages: string; shipped: Awaited<ReturnType<typeof loadShipped>>; words: ReturnType<typeof pickWords>; fact: string };

await declared
  .setup(({ defer, scratch: SCRATCH }) => {
    /** Every failure recorded, for the kinds printed once the legs end. */
    const recorded: string[] = [];
    defer(() => {
      for (const failure of recorded) say(`${kindOf(failure)}: ${failure.slice(0, 200)}`);
    });
    /** A leg's `fail` as the legs' helpers call it: printed, kept for its kind, and a tag that names the leg's letter keeps it once. */
    const failOf = (ctx: LegContext, id: string) => (tag: string, what: string) => {
      recorded.push(`${tag} — ${what}`);
      say(`FAIL ${tag} — ${what.slice(0, 300)}`);
      ctx.fail(tag.startsWith(`${id}:`) ? tag.slice(id.length + 1) : tag, what);
    };
    const noteOf = (ctx: LegContext) => (line: string) => {
      ctx.evidence(line);
      say(line);
    };
    let prepared: Promise<Prepared | undefined> | undefined;
    /** The keys, the coding run's account, the pages and the held-out words, once; undefined when blocked, said once. */
    const prepare = (fail: (tag: string, what: string) => void) =>
      (prepared ??= (async () => {
        if (!keysServing(REAL_MODEL).some((key) => (process.env[key] ?? "") !== "")) {
          fail("blocked", `no key here serves ${REAL_MODEL}; set one of ${keysServing(REAL_MODEL).join(", ")}`);
          return undefined;
        }
        if (harness === "claude-code") {
          // A cold Claude Code start on a busy machine can take past the probe's 10 s default.
          const probe = await probeClaudeCodeAccount({ env: claudeCodeEnv(), timeoutMs: 60_000 } as never);
          if (probe.status !== "account") {
            fail("blocked", `no Claude Code account for the coding run (${show(probe)})`);
            return undefined;
          }
        }
        mkdirSync(SCRATCH, { recursive: true });
        say("building Shift Manager's pages");
        const pages = await buildShiftManagerPages(join(SCRATCH, "pages"));
        const shipped = await loadShipped(REPO_ROOT);
        const words = pickWords();
        const fact = harness === "claude-code" ? `FSD-${RUN_STAMP.replace(/_/g, "")}-${randomBytes(4).toString("hex")}` : "";
        say(`held out: ${show(words)}; coding run on ${harness}`);
        return { pages, shipped, words, fact };
      })());
    /** The context the legs' helpers take, for one leg. */
    const contextFor =
      (prep: Prepared, fail: Context["fail"], note: Context["note"]) =>
      (alice: Context["alice"], files: { proof: string; store: string }): Context => ({
        alice,
        words: prep.words,
        proof: files.proof,
        store: files.store,
        coding: fixture.coding,
        fact: prep.fact,
        harness,
        sweepMs: SWEEP_MS,
        fail,
        note,
        say,
      });
    let walking: Promise<{ serving: Serving; alice: Context["alice"] }> | undefined;
    /** Legs a to d and j1's one Lab, started by the first of them that runs. */
    const walk = (prep: Prepared) =>
      (walking ??= (async () => {
        const serving: Serving = { scratch: SCRATCH, pages: prep.pages, files: labFiles(SCRATCH, "walk", prep.words), harness, fact: prep.fact, sweepMs: SWEEP_MS };
        const served: ServedShiftManager = await serveLab(serving, "walk");
        defer(async () => {
          if (recorded.length > 0) say(`Lab log tail:\n${served.log().slice(-4000)}`);
          await served.stop();
        });
        say(`the Lab at ${served.origin}`);
        return { serving, alice: await aliceIn(prep.shipped, served.origin) };
      })());
    /** A leg on the walk's Lab: its context, or undefined when the run is blocked. */
    const onWalk = async (ctx: LegContext, id: string): Promise<Context | undefined> => {
      const fail = failOf(ctx, id);
      const prep = await prepare(fail);
      if (prep === undefined) return undefined;
      const { serving, alice } = await walk(prep);
      return contextFor(prep, fail, noteOf(ctx))(alice, serving.files);
    };
    /** Leg a's six tasks, which leg b answers. */
    const state: { filed?: Filed } = {};
    return { prepare, contextFor, failOf, noteOf, onWalk, state };
  })

  // ---- nc: a run with no conversation, model-free, on a host of its own (FIX-2774) ----
  .leg("nc", "a worker's run with no conversation asks", async (ctx) => {
    mkdirSync(ctx.scratch, { recursive: true });
    await legNoConversation(ctx.scratch, ctx.failOf(ctx, "nc"), ctx.noteOf(ctx));
  })
  // ---- legs a to d, on one Lab ----
  .leg("a", "six stops at once", async (ctx) => {
    const c = await ctx.onWalk(ctx, "a");
    if (c === undefined) return;
    ctx.state.filed = await legA(c);
    ctx.over("the six tasks filed", Object.values(ctx.state.filed.ids));
  })
  .leg("b", "each answered once in the Inbox", async (ctx) => {
    if (ctx.state.filed === undefined) throw new Error("leg b answers leg a's stops: run it with a (GOAL_LEGS=a,b)");
    const c = await ctx.onWalk(ctx, "b");
    if (c !== undefined) await legB(c, ctx.state.filed);
  })
  .leg("c", "cancelled while they wait", async (ctx) => {
    const c = await ctx.onWalk(ctx, "c");
    if (c !== undefined) await legC(c);
  })
  .leg("d", "steered while they wait", async (ctx) => {
    const c = await ctx.onWalk(ctx, "d");
    if (c !== undefined) await legD(c);
  })
  .leg("j1", "a filer hears its task's question, and steers", async (ctx) => {
    const c = await ctx.onWalk(ctx, "j1");
    if (c !== undefined) await journeyFiles(c);
  })
  // ---- j2: deadlines and a stop, on a host of their own ----
  .leg("j2", "deadlines and a user's stop", async (ctx) => {
    const fail = ctx.failOf(ctx, "j2");
    const prep = await ctx.prepare(fail);
    if (prep === undefined) return;
    const serving: Serving = { scratch: ctx.scratch, pages: prep.pages, files: labFiles(ctx.scratch, "j2", prep.words), harness: "stub", fact: "", sweepMs: 1_000, userDeadlineMs: 15_000 };
    await journeyDeadlines(serving, prep.shipped, ctx.contextFor(prep, fail, ctx.noteOf(ctx)));
  })
  // ---- j3: the host restarts while six wait ----
  .leg("j3", "the host restarts while six wait", async (ctx) => {
    const fail = ctx.failOf(ctx, "j3");
    const prep = await ctx.prepare(fail);
    if (prep === undefined) return;
    const serving: Serving = { scratch: ctx.scratch, pages: prep.pages, files: labFiles(ctx.scratch, "j3", prep.words), harness, fact: prep.fact, sweepMs: SWEEP_MS };
    await journeyRestart(serving, prep.shipped, ctx.contextFor(prep, fail, ctx.noteOf(ctx)));
  })
  .run();
