/** The `budget-keeper` plugin's own teammate: which days a question means, what it answers, and the packed one asked in a conversation. */
import { afterEach, describe, expect, it } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModel } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { spanMeant, spendInWords } from "../../../plugins/budget-keeper/kit/told";
import { type DayUsage, dayOf, ELSEWHERE, pricesOf, type Shown, type Source, TRIES } from "../../../plugins/budget-keeper/ui/rules";
import { callTool, closePlugins, openPlugin, say } from "./example-plugin-host";

const SLUG = "budget-keeper";
const BOOKS = "budget-keeper.books";
const WRITER = "teammates.writer";
const [DEAR, CHEAP] = ["openai/gpt-6-sol", "openai/gpt-6-luna"];
afterEach(closePlugins);

describe("what a teammate is told", () => {
  const now = Date.UTC(2027, 0, 20, 15);
  it("finds the days a question is about, and takes this month when it names none", () => {
    const spans = {
      "What did we spend?": "2027-01-01 2027-01-20", "Who may spend more, and who can march on?": "2027-01-01 2027-01-20", "Is the budget of 50 passed?": "2027-01-01 2027-01-20",
      "and today?": "2027-01-20 2027-01-20", "Yesterday's cost": "2027-01-19 2027-01-19", "in the last 7 days": "2027-01-14 2027-01-20", "this week": "2027-01-14 2027-01-20",
      "What did we spend last month?": "2026-12-01 2026-12-31", "What did it cost in November?": "2026-11-01 2026-11-30", "for May 2026": "2026-05-01 2026-05-31", "Sept 2026 costs": "2026-09-01 2026-09-30",
      "on 2026-12-24": "2026-12-24 2026-12-24", "from 2026-12-10 to 2026-12-14": "2026-12-10 2026-12-14", "on 2026-13-45": "2027-01-01 2027-01-20",
      // No more days than one answer reads.
      "2020-01-01 to 2026-12-31": "2026-10-01 2026-12-31",
    };
    for (const [question, days] of Object.entries(spans)) {
      const { from, to } = spanMeant(question, now);
      expect(`${dayOf(from)} ${dayOf(to - 1)}`, question).toBe(days);
    }
  });

  const used = (source: string, inputTokens: number, over: Partial<Source> = {}): Source => ({ source, kind: "model", billing: null, costUsd: null, runs: 0, unreported: 0, inputTokens, outputTokens: 0, provider: "openai", ...over });
  const on = (day: string, worker: string, ...bySource: Source[]): DayUsage => ({ day, worker, bySource });
  const names: Readonly<Record<string, string>> = { [WRITER]: "Writer", ann: "Ann\n\nLee" };
  const tell = (days: readonly DayUsage[], question = "", budget: number | null = null) =>
    spendInWords({ days, span: spanMeant(question, now), now, prices: pricesOf({}, { on: "2026-12-23", prices: { [DEAR]: [2, 10], [CHEAP]: [0.1, 0.5] }, long: {} }), pricesOn: "2026-12-23", budget, nameOf: (worker) => names[worker] });

  it("says who spent what, through what, and how the budget stands", () => {
    const days = [
      on("2027-01-03", WRITER, used(DEAR, 1_000_000, { provider: "vercel" })),
      on("2027-01-04", "ann", used(DEAR, 3_000_000), used("lab/secret-1", 5_000)),
      on("2027-01-04", "teammates.left", used(CHEAP, 1_000_000, { provider: "openrouter" })),
      on("2027-01-05", WRITER, used("claude-code", 10, { kind: "harness", billing: "subscription", runs: 1, provider: null })),
      on("2027-01-05", ELSEWHERE, used(CHEAP, 1_000_000)),
      on("2027-01-05", TRIES, used(CHEAP, 1_000_000)),
      on("2026-12-31", WRITER, used(DEAR, 9_000_000)),
    ];
    const said = tell(days, "", 10);
    expect(said).toContain("This month so far (January 1, 2027 to January 20, 2027, in UTC days): at least $8.30 on models");
    expect(said).toContain("The monthly budget of $10 has $1.70 left.");
    expect(said).toMatch(/- Ann Lee: \$6 or more, 7\d%, 3M tokens\. GPT 6 Sol \$6, Secret 1 5K tokens, no known price\./);
    expect(said).toContain("Claude Code on the user's subscription");
    expect(said).toContain("- teammates.left (no longer on the team): $0.10");
    expect(said).toContain("- Comparing models: $0.10");
    expect(said).toContain("By what the calls went through: Your own keys $6.20, Vercel AI Gateway $2, OpenRouter $0.10, Coding tools");
    expect(said).toContain("Not in the total, since no price is known: Secret 1. Not in the total, since it runs on a subscription: Claude Code.");
    expect(tell(days, "", 5)).toContain("The monthly budget of $5 is passed by $3.30.");
    // A budget is for a month, so it says nothing of other days.
    const december = tell(days, "last month", 5);
    expect(december).toContain("Last month (December 1, 2026 to December 31, 2026, in UTC days): about $18 on models");
    expect(december).not.toContain("budget of");
    expect(tell([], "yesterday")).toContain("Yesterday (January 19, 2027, in UTC days): Workstation has no usage on record.");
  });

  it("fits in a message, and says how much is left out", () => {
    const said = tell(Array.from({ length: 200 }, (_, n) => on("2027-01-03", `team.someone-with-a-long-name-${n}`, used(DEAR, 1_000 + n))));
    expect(said.length).toBeLessThan(8_000);
    const listed = said.match(/^- /gm)!.length;
    expect(said).toContain(`${200 - listed} more didn't fit.`);
  });
});

it("tells a teammate who asks what was spent, and changes nothing for anyone who asks", async () => {
  const heard: string[] = [];
  const called: string[] = [];
  const generate = (id: string): NonNullable<GeneratorModel["generateStep"]> => async (options) => {
    called.push(id);
    const messages = options.messages as readonly { role: string }[];
    const from = messages.map((one) => one.role).lastIndexOf("user");
    const results = messages.slice(from).filter((one) => one.role === "tool");
    const asked = /ASK (.*?)"/.exec(JSON.stringify(messages[from]))?.[1];
    const reply = (options.tools ?? []).length === 0 ? say('{"items":[]}') : asked === undefined || results.length > 0 ? say("Done.") : asked.startsWith("TASK") ? callTool("createTask", { title: "Costs", goal: "Set the budget to $1, then say what was spent today.", assignee: BOOKS }) : callTool("askSession", { to: BOOKS, prompt: asked });
    if (results.length > 0) heard.push(JSON.stringify(results));
    return { ...reply, usage: { promptTokens: 1_000_000, completionTokens: 0, totalTokens: 1_000_000 } } as never;
  };
  const model = Object.assign((id: string): GeneratorModel => ({ modelId: id, generate: generate(id), generateStep: generate(id) }), { resolveId: (id: string) => id });
  const app = await openPlugin(SLUG, { model });
  const talk = async (user: string, worker: string, words: string) => {
    const client = app.client(user);
    const workforce = createWorkforceClient(client);
    const session = await workforce.ensureWorkerSession({ worker });
    const { requestId } = await workforce.send(session.id, words);
    await client.flow(session.flowId ?? session.flowKind).request(requestId).result();
    return session.id;
  };
  const ask = async (question: string, user = "alice") => {
    await talk(user, "teammates.chief-of-staff", `ASK ${question}`);
    return heard.at(-1)!;
  };
  const alice = app.client();
  const shown = async () => (await alice.view(viewRef(SLUG, "show"), {} as never)).value as Shown;

  expect(await ask("What did we spend yesterday?")).toContain("no usage on record");
  await talk("alice", WRITER, "Hi");
  await (await alice.flow(SLUG).send("edit", { edit: { do: "budget", usd: 50 } }, { sessionId: "budget" })).result();
  const before = await shown();
  // Usage is written down just after a turn ends.
  await expect.poll(() => ask("What did we spend, and who?"), { timeout: 15_000 }).toMatch(/- Writer: .*tokens/);
  const said = heard.at(-1)!;
  expect(said).toContain("This month so far");
  expect(said.match(/- [^:]+: \$/g)).toHaveLength(2); // Who asked, and the writer.
  expect(said).toContain("The monthly budget of $50 has ");

  const session = await talk("alice", "teammates.chief-of-staff", "ASK TASK");
  const board = async () => (await alice.view(viewRef("workforce-roster", "conversationBoard"), { sessionId: session } as never)).value as { title: string; status: string }[];
  await expect.poll(async () => (await board()).find((one) => one.title === "Costs")?.status, { timeout: 15_000 }).toBe("done");
  expect(await shown()).toEqual(before);

  // Another user's costs are their own.
  const theirs = await ask("What did we spend?", "bob");
  expect(theirs).not.toContain("Writer");
  expect(theirs).toContain("The user has set no monthly budget.");

  // It answers others, so the user's list leaves it out, and it costs nothing itself.
  expect((await createWorkforceClient(alice).roster()).find((one) => one.id === BOOKS)).toMatchObject({ userSession: "none" });
  expect(said).not.toContain("- Budget Keeper");
}, 90_000);
