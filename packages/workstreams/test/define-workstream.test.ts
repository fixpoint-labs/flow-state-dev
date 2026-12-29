/**
 * `defineWorkstream` refuses, before anything runs, every config that would break a run: one that
 * could loop with no cap, end with no verdict, or move to a milestone that doesn't exist. And an
 * act or judge is a block that runs on its own, from a plain milestone input, with no workstream
 * around it.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import { testBlock } from "@flow-state-dev/testing";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  actOutputSchema,
  defineWorkstream,
  judgementSchema,
  milestoneInputSchema,
  type ActBlock,
  type JudgeBlock,
  type MilestoneInput,
  type WorkstreamConfig,
} from "../src/index";

/** A judge that can return exactly these verdicts, deciding by the milestone input. */
function judgeOf(name: string, verdicts: [string, ...string[]], decide: (input: MilestoneInput) => string = () => verdicts[0]) {
  return handler({
    name,
    inputSchema: milestoneInputSchema,
    outputSchema: judgementSchema.extend({ verdict: z.enum(verdicts) }),
    execute: (input) => ({ verdict: decide(input) as (typeof verdicts)[number], reason: `${name} read round ${input.round}` }),
  });
}

const review = handler({
  name: "review",
  inputSchema: milestoneInputSchema,
  outputSchema: actOutputSchema,
  execute: (input) => `reviewed ${String(input.input.head)} (round ${input.round})`,
});

/** The Pull Request workstream's shape: three milestones, each able to go back to review. */
function pullRequest(): WorkstreamConfig {
  return {
    name: "pull-request",
    milestones: {
      reviewed: {
        act: review,
        judge: judgeOf("reviewed-judge", ["clean", "pushed", "wait"]),
        verdicts: { clean: "next", pushed: { to: "reviewed", maxRounds: 3 } },
      },
      checksGreen: {
        judge: judgeOf("checks-judge", ["green", "pushed", "wait", "ask"]),
        verdicts: { green: "next", pushed: { to: "reviewed", maxRounds: 3 } },
      },
      merged: {
        judge: judgeOf("merged-judge", ["merged", "pushed", "wait"]),
        verdicts: { merged: "done", pushed: { to: "reviewed", maxRounds: 3 } },
      },
    },
  };
}

/** The config with one milestone changed. */
function withMilestone(name: string, change: (m: WorkstreamConfig["milestones"][string]) => WorkstreamConfig["milestones"][string]) {
  const config = pullRequest();
  return { ...config, milestones: { ...config.milestones, [name]: change(config.milestones[name] ?? {}) } };
}

describe("defineWorkstream: the configs it accepts", () => {
  it("defines the Pull Request workstream, its milestones in key order", () => {
    const defined = defineWorkstream(pullRequest());
    expect(defined.order).toEqual(["reviewed", "checksGreen", "merged"]);
    expect(defined.name).toBe("pull-request");
  });

  it.each<[string, WorkstreamConfig]>([
    [
      "a milestone with no judge before the last moves on once its act has run",
      { name: "w", milestones: { draft: { act: review }, done: { judge: judgeOf("j", ["ok"]), verdicts: { ok: "done" } } } },
    ],
    ["a milestone with no act is judged straight away", { name: "w", milestones: { only: { judge: judgeOf("j", ["ok"]), verdicts: { ok: "next" } } } }],
    ["a judge that only waits or asks needs no verdicts", { name: "w", milestones: { only: { judge: judgeOf("j", ["wait", "ask"]) } } }],
    [
      "a forward move needs no maxRounds",
      {
        name: "w",
        milestones: {
          a: { judge: judgeOf("a", ["skip"]), verdicts: { skip: { to: "c" } } },
          b: { act: review },
          c: { judge: judgeOf("c", ["ok"]), verdicts: { ok: "done" } },
        },
      },
    ],
    [
      "a judge's verdict may be a literal or a union of literals",
      {
        name: "w",
        milestones: {
          a: {
            judge: handler({
              name: "literal-judge",
              inputSchema: milestoneInputSchema,
              outputSchema: z.object({ verdict: z.union([z.literal("ok"), z.literal("wait")]), reason: z.string() }),
              execute: () => ({ verdict: "ok" as const, reason: "fine" }),
            }),
            verdicts: { ok: "done" },
          },
        },
      },
    ],
  ])("%s", (_, config) => {
    expect(() => defineWorkstream(config)).not.toThrow();
  });
});

describe("defineWorkstream: every mistake is refused when defined, by name", () => {
  // Each row is one mistake. The error names the milestone and the verdict at fault, so the
  // author can fix it without running anything.
  it.each<[string, WorkstreamConfig, RegExp]>([
    ["no milestones", { name: "w", milestones: {} }, /no milestones/],
    [
      "a move back with no maxRounds",
      withMilestone("merged", (m) => ({ ...m, verdicts: { merged: "done", pushed: { to: "reviewed" } } })),
      /milestone "merged"'s verdict "pushed" goes back to "reviewed" with no maxRounds/,
    ],
    [
      "a move to the milestone itself with no maxRounds",
      withMilestone("reviewed", (m) => ({ ...m, verdicts: { clean: "next", pushed: { to: "reviewed" } } })),
      /milestone "reviewed"'s verdict "pushed" goes back to "reviewed" with no maxRounds/,
    ],
    [
      "a move to an unknown milestone",
      withMilestone("checksGreen", (m) => ({ ...m, verdicts: { green: { to: "deployed" }, pushed: { to: "reviewed", maxRounds: 3 } } })),
      /milestone "checksGreen"'s verdict "green" goes to unknown milestone "deployed"/,
    ],
    [
      "a last milestone with no judge",
      { name: "w", milestones: { reviewed: { judge: judgeOf("j", ["ok"]), verdicts: { ok: "next" } }, merged: { act: review } } },
      /the last milestone, "merged", has no judge/,
    ],
    [
      "a number for a milestone name",
      { name: "w", milestones: { "1": { judge: judgeOf("j", ["ok"]), verdicts: { ok: "done" } } } },
      /milestone "1"'s name looks like a number/,
    ],
    [
      "a built-in verdict redefined",
      withMilestone("reviewed", (m) => ({ ...m, verdicts: { clean: "next", pushed: { to: "reviewed", maxRounds: 3 }, wait: "next" } })),
      /milestone "reviewed"'s verdict "wait" is built in/,
    ],
    [
      "ask redefined",
      withMilestone("merged", (m) => ({ ...m, verdicts: { merged: "done", pushed: { to: "reviewed", maxRounds: 3 }, ask: "done" } })),
      /milestone "merged"'s verdict "ask" is built in/,
    ],
    [
      "verdicts with no judge to return them",
      { name: "w", milestones: { a: { act: review, verdicts: { ok: "next" } }, b: { judge: judgeOf("j", ["ok"]), verdicts: { ok: "done" } } } },
      /milestone "a" has verdicts but no judge/,
    ],
    [
      "a maxRounds below 1",
      withMilestone("merged", (m) => ({ ...m, verdicts: { merged: "done", pushed: { to: "reviewed", maxRounds: 0 } } })),
      /milestone "merged"'s verdict "pushed" has maxRounds 0/,
    ],
    [
      "a verdict the judge can return that has nowhere to go",
      withMilestone("checksGreen", (m) => ({ ...m, verdicts: { green: "next" } })),
      /milestone "checksGreen"'s judge can return "pushed", which isn't in its verdicts/,
    ],
    [
      // An Object.prototype name must still need its own move: `verdicts: {}` has none.
      "a verdict named constructor with no move for it",
      { name: "w", milestones: { only: { judge: judgeOf("j", ["constructor"]), verdicts: {} } } },
      /milestone "only"'s judge can return "constructor", which isn't in its verdicts/,
    ],
    [
      "a verdict named toString with no move for it",
      { name: "w", milestones: { only: { judge: judgeOf("j", ["toString"]), verdicts: {} } } },
      /milestone "only"'s judge can return "toString", which isn't in its verdicts/,
    ],
    [
      "a judge whose verdict is any string, so its verdicts can't be checked",
      withMilestone("merged", (m) => ({
        ...m,
        judge: handler({
          name: "open-judge",
          inputSchema: milestoneInputSchema,
          outputSchema: judgementSchema,
          execute: () => ({ verdict: "merged", reason: "looks merged" }),
        }),
      })),
      /milestone "merged"'s judge "open-judge" doesn't declare its verdicts/,
    ],
    [
      "the lab's event map",
      { ...pullRequest(), on: { "review-comment": { to: "reviewed" } } } as unknown as WorkstreamConfig,
      /"on" is not a workstream key/,
    ],
    [
      "the lab's opening event",
      { ...pullRequest(), opensOn: { event: "pr-opened" } } as unknown as WorkstreamConfig,
      /"opensOn" is not a workstream key/,
    ],
  ])("%s", (_, config, message) => {
    expect(() => defineWorkstream(config)).toThrow(message);
  });

  it("refuses answers the milestone has no verdict for", () => {
    const config: WorkstreamConfig = {
      name: "asks",
      milestones: {
        only: { judge: judgeOf("j", ["ok", "stop"]), verdicts: { ok: "done", stop: "end" }, answers: ["stop", "skip"] },
        empty: { judge: judgeOf("k", ["ok"]), verdicts: { ok: "done" }, answers: [] },
      },
    };
    expect(() => defineWorkstream(config)).toThrow(/milestone "only"'s answer "skip" isn't one of its verdicts[\s\S]*milestone "empty" lists no answers/);
    expect(() => defineWorkstream({ name: "ok", milestones: { only: { judge: judgeOf("j", ["ok", "stop"]), verdicts: { ok: "done", stop: "end" }, answers: ["stop", "next"] } } })).not.toThrow();
  });

  it("reports every mistake at once, in one error", () => {
    const config: WorkstreamConfig = {
      name: "broken",
      milestones: {
        "7": { act: review, verdicts: { ok: "next" } },
        b: { judge: judgeOf("j", ["ok", "back"]), verdicts: { ok: { to: "nowhere" }, back: { to: "7" } } },
        c: { act: review },
      },
    };
    let error: Error | undefined;
    try {
      defineWorkstream(config);
    } catch (e) {
      error = e as Error;
    }
    expect(error?.message.split("\n")).toEqual([
      'workstream "broken" can\'t be defined:',
      '  - milestone "7"\'s name looks like a number, which breaks key order',
      '  - milestone "7" has verdicts but no judge to return them',
      '  - milestone "b"\'s verdict "ok" goes to unknown milestone "nowhere"',
      '  - milestone "b"\'s verdict "back" goes back to "7" with no maxRounds',
      '  - the last milestone, "c", has no judge, so the workstream would end on an act alone',
    ]);
  });
});

describe("a judge whose schema another copy of zod made", () => {
  // An npm install can nest a zod per package, and a schema from one copy is not an instance of
  // another copy's classes. The judge's verdicts are still read, so they are still checked.
  let dir: string;
  let other: typeof z;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "zod-copy-"));
    cpSync(dirname(createRequire(import.meta.url).resolve("zod/package.json")), join(dir, "zod"), { recursive: true });
    other = ((await import(pathToFileURL(join(dir, "zod", "index.js")).href)) as { z: typeof z }).z;
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function otherJudge(verdicts: [string, ...string[]]): JudgeBlock {
    return handler({
      name: "other-zod-judge",
      inputSchema: milestoneInputSchema,
      outputSchema: other.object({ verdict: other.enum(verdicts), reason: other.string() }),
      execute: () => ({ verdict: verdicts[0], reason: "fine" }),
    }) as unknown as JudgeBlock;
  }

  it("defines when every verdict has a move", () => {
    expect(() => defineWorkstream({ name: "w", milestones: { only: { judge: otherJudge(["ok", "wait"]), verdicts: { ok: "done" } } } })).not.toThrow();
  });

  it("still refuses a verdict with nowhere to go", () => {
    expect(() => defineWorkstream({ name: "w", milestones: { only: { judge: otherJudge(["ok", "pushed"]), verdicts: { ok: "done" } } } })).toThrow(
      /milestone "only"'s judge can return "pushed", which isn't in its verdicts/,
    );
  });
});

describe("an act and a judge run alone, on a plain milestone input", () => {
  // No workstream session: the input is everything the block reads, so a test (or another app)
  // passes it directly.
  const input: MilestoneInput = {
    workstream: "pull-request",
    milestone: "reviewed",
    input: { head: "abc123" },
    round: 2,
    reason: "pushed",
    event: { kind: "review-comment", body: "rename this" },
    did: null,
  };

  it("an act that is a sequencer returns a line for the history", async () => {
    const act: ActBlock = sequencer({ name: "review-act", inputSchema: milestoneInputSchema }).step(review);
    const result = await testBlock(act, { input });
    expect(result.error).toBeNull();
    expect(actOutputSchema.parse(result.output)).toBe("reviewed abc123 (round 2)");
  });

  it("a judge reads the event in its input, and its judgement parses", async () => {
    const judge: JudgeBlock = judgeOf("reviewed-judge", ["clean", "pushed"], (i) => (i.event ? "pushed" : "clean"));
    const result = await testBlock(judge, { input });
    expect(result.error).toBeNull();
    expect(judgementSchema.parse(result.output)).toEqual({ verdict: "pushed", reason: "reviewed-judge read round 2" });
    expect((await testBlock(judge, { input: { ...input, event: null, reason: "entered" } })).output).toMatchObject({ verdict: "clean" });
  });
});
