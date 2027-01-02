/**
 * Goal check for FIX-3539: a user follows a piece of work and steers it from Workstation's own pages.
 * Legs, signal and the control are in goal.md.
 *
 * Workstation in this process (`outside-text-gets-limited-tools/host.mts`), served to a real Chromium
 * with pages built here. What the issue decides, its coder and GitHub are scripted. Each browser
 * profile is signed in as one user. Nothing is sent to an item except by a click on a page.
 *
 * Run: pnpm tsx goals/work-items/follow-and-steer-an-item/run.mts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { harnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { serve } from "@flow-state-dev/node";
import { noticeWorkItem, workItemResources } from "@flow-state-dev/work-items";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Page } from "playwright";
import { z } from "zod";
import { goal, type LegContext } from "../../lib/goal.mts";
import { loadFixture, stripIntentOverrides } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { word } from "../../lib/pull-requests/workstation.mts";
import { obeyingModel, openTeamApp, outsideWorld } from "../../webhook-routing/outside-text-gets-limited-tools/host.mts";
import { buildWorkstationPages, pickList, signedInUser, type PagePatch } from "../../workstation-lab/lab.mts";

interface Question { text: string; options: [string, string] }
const fixture = loadFixture<{ people: [string, string]; titles: string[]; goal: string; criteria: string[]; tasks: string[]; questions: Question[]; stranger: string }>(import.meta.url);
const CODER = "teammates.goal-coder";
const LEAD = "teammates.chief-of-staff";
const WAIT = 30_000;
const shuffled = <T,>(from: readonly T[]): T[] => from.map((value) => [Math.random(), value] as const).sort(([a], [b]) => a - b).map(([, value]) => value);

/** `inbox-workers-only`: what waits on the user is what its workers ask, as it was before items had screens. */
const WORKERS_ONLY: PagePatch[] = [{ file: "src/lib/status.ts", from: "[...needsOf(inbox), ...itemNeedsOf(items)]", to: "[...needsOf(inbox), ...itemNeedsOf([])]", why: "only workers' questions wait on you" }];

/** A session that heard of something at a source, as the one that watches a repository does: it makes the same call. */
const NOTICER = "goal-noticer";
const seenSchema = z.object({ type: z.string(), key: z.string() });
const noticer = defineKit({
  name: NOTICER,
  requires: [workforce],
  contributes: () => ({
    [workforce.slots.flows]: {
      [NOTICER]: () => [defineFlow({
        kind: NOTICER,
        actions: { notice: { inputSchema: seenSchema, block: handler({ name: "goal-notice", inputSchema: seenSchema, outputSchema: z.null(), resources: workItemResources, execute: async (item, ctx) => (await noticeWorkItem(ctx, item), null) }) } },
      })({ id: NOTICER })],
    },
  }),
  install: () => ({ flows: [] }),
} as never)();

async function setup({ scratch, defer, control, say, until }: LegContext) {
  stripIntentOverrides();
  const pages = buildWorkstationPages(scratch, control === "inbox-workers-only" ? WORKERS_ONLY : [], say);
  const root = join(scratch, "workstation");
  mkdirSync(root, { recursive: true });
  const world = outsideWorld();
  defer(() => world.close());
  const stranger = { n: 100 + Math.floor(Math.random() * 900), title: `${fixture.stranger} ${word()}` };
  // GitHub's one pull request that nobody here opened.
  const outside = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.endsWith(`/repos/acme/api/pulls/${stranger.n}`)) return outside(input, init);
    return Response.json({ number: stranger.n, title: stranger.title, html_url: `https://github.com/acme/api/pull/${stranger.n}`, state: "open", draft: false, merged: false, mergeable: true, user: { login: "mallory" }, head: { sha: "c".repeat(40), ref: "bump" }, base: { ref: "main" } });
  }) as typeof fetch;
  defer(() => void (globalThis.fetch = outside));

  // A task runs until it's let go, so a page can be read while it does.
  let letGo = () => {};
  let held = Promise.resolve();
  const hold = () => void (held = new Promise((resolve) => (letGo = resolve)));
  defer(() => letGo());
  const coder = harnessStub({ finalMessage: () => "Done: there was nothing to change in the repository.", duringRun: async (_run: StubRun) => held });

  const obeying = obeyingModel();
  /** What the issue's own prompts answer: the plan, and a look at the finished work that finds it all there. */
  const scripted: Record<string, () => unknown> = {
    "issue-plan-tasks": () => ({ tasks: shuffled(fixture.tasks).slice(0, 2).map((line) => ({ line: `${line} (${word()})`, after: [] })) }),
    "issue-judge": () => ({ criteria: fixture.criteria.map((_each, n) => ({ number: n + 1, verdict: "met", reason: "It was looked at, and it holds." })) }),
  };
  const resolver = Object.assign(
    ((id: string, block?: string) => {
      const answers = scripted[block ?? ""];
      if (answers === undefined) return obeying.resolver(id, block);
      return { modelId: id, generateStep: async () => ({ structuredOutput: answers(), finishReason: "stop" as const }) };
    }) as unknown as ModelResolver,
    { resolveId: (id: string) => id, resolveEvaluationModel: obeying.resolver.resolveEvaluationModel },
  );
  const app = await openTeamApp({
    root,
    model: { ...obeying, resolver } as never,
    plugin: { mixin: `poster-${word()}`, tool: `post_${word()}` },
    tools: { [LEAD]: [] },
    user: signedInUser,
    kits: [noticer],
    prepare: ({ tree }) => {
      mkdirSync(join(tree, "teams/teammates/workers/goal-coder"), { recursive: true });
      writeFileSync(join(tree, "teams/teammates/workers/goal-coder/WORKER.md"), "---\nname: Goal coder\ndescription: Runs coding tasks.\nflow: coder\nharness: goal-coder\n---\n\nYou run coding tasks.\n");
    },
    workstation: { moreHarnesses: [{ id: "goal-coder", label: "Goal coder", agent: coder.slot as never, readiness: async () => ({ ready: true }), pass: [] }] },
  });
  const [alice, bob] = fixture.people;
  const served = await serve(app.host as never, { port: 0, host: "127.0.0.1", staticDir: pages, devtoolConfig: { userId: alice }, disposeOnClose: false });
  defer(async () => {
    letGo();
    await served.close();
    await app.close();
  });
  const browser = await launchChromium();
  defer(() => browser.close().catch(() => undefined));
  const shots = join(scratch, "shots");
  mkdirSync(shots, { recursive: true });
  const origin = `http://127.0.0.1:${served.port}`;

  /** A page of `user`'s own browser, where `at` says. */
  const open = async (user: string, at = "/", look: { width?: number; dark?: boolean } = {}): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: look.width ?? 1280, height: look.width === undefined ? 900 : 844 }, deviceScaleFactor: 2, colorScheme: look.dark === true ? "dark" : "light", extraHTTPHeaders: { "x-user": user } });
    // tsx wraps the functions `evaluate` ships in `__name(…)`. The page is served for Alice, so somebody else's says who they are first.
    await context.addInitScript(`window.__name = (fn) => fn; ${user === alice ? "" : `Object.defineProperty(window, "__FSD_DEVTOOL_CONFIG__", { value: ${JSON.stringify({ userId: user })}, writable: false });`}`);
    const page = await context.newPage();
    page.setDefaultTimeout(WAIT);
    await page.goto(`${origin}${at}`);
    await page.getByRole("navigation", { name: "Rail" }).waitFor({ state: "attached" });
    return page;
  };
  const item = (page: Page) => page.locator("[data-item-page]");
  const main = await open(alice);
  // A reload would lose it.
  await main.evaluate(() => void ((window as never as { loadedOnce: boolean }).loadedOnce = true));
  return {
    app, obeying, hold, letGo: () => letGo(), stranger, alice, bob, open, main, item, browser, runs: coder.runs,
    lead: `/?worker=${encodeURIComponent(LEAD)}`,
    coder: `/?worker=${encodeURIComponent(CODER)}`,
    pages: { shared: undefined as Page | undefined },
    never: async () => (await main.evaluate(() => (window as never as { loadedOnce?: boolean }).loadedOnce)) === true,
    state: (page: Page) => item(page).locator("[data-item-state]").innerText(),
    holder: (page: Page) => item(page).locator("[data-item-holder]").innerText(),
    /** Wait until the page says it, with nothing pressed. */
    until: async <T,>(read: () => Promise<T>, want: (now: T) => boolean, ms = WAIT): Promise<T | undefined> => until(() => read().catch(() => undefined as T), (now) => now !== undefined && want(now), { ms, every: 100 }),
    /** Fill in *New issue* on the page and send it; the page then shows the item. */
    add: async (page: Page, title: string) => {
      await pickList(page, "Work");
      await page.getByRole("button", { name: "New issue" }).click();
      const form = page.getByRole("form", { name: "New issue" });
      await form.getByLabel(/^Title/).fill(title);
      await form.getByLabel(/^Goal/).fill(fixture.goal);
      await form.getByLabel(/^Criteria/).fill(fixture.criteria.join("\n"));
      await form.getByLabel(/^Coder/).selectOption(CODER);
      await form.getByRole("button", { name: "Add and start" }).click();
      await page.getByRole("article", { name: title }).waitFor();
      return page.url().slice(origin.length);
    },
    /** Write to the item's orchestrator on its page, which then asks `question`. */
    asks: async (page: Page, { text, options }: Question) => {
      const play = `play-${word()}`;
      obeying.teach(play, [{ tool: "askUser", args: { question: text, options } }]);
      const talk = item(page).getByRole("button", { name: /^Conversation/ });
      if ((await talk.getAttribute("aria-expanded")) !== "true") await talk.click();
      await item(page).getByLabel("Message its orchestrator").fill(`Ask me before you go on. [do:${play}]`);
      await item(page).getByRole("button", { name: "Send", exact: true }).click();
    },
    card: (page: Page, title: string) => page.getByRole("region", { name: `${title} waits for you` }),
    shoot: (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) }),
  };
}
type Leg = Omit<LegContext, "until"> & Awaited<ReturnType<typeof setup>>;

const [first, second] = shuffled(fixture.titles) as [string, string];
const [fromCard, fromPage] = shuffled(fixture.questions) as [Question, Question];
let at = "";

await goal("work-items › follow and steer an item", { model: "n/a (scripted)", issue: "FIX-3539" })
  .control("inbox-workers-only", { mustFail: ["b:question-shows-in-the-chat"], alsoRed: ["b:answered-in-the-chat", "b:answered-on-the-page"], legs: ["b"] })
  .setup(setup)
  .leg("a", "an issue from the form reaches done on the page, with no reload, and its tasks sit under its name while it runs", async (ctx: Leg) => {
    const { main, hold, letGo, add, item, state, until, open, coder, never, shoot, check, equal, evidence } = ctx;
    hold();
    at = await add(main, first);
    const running = await until(() => state(main), (now) => now === "In progress");
    equal("runs", running, "In progress", "the page while its tasks run");
    const side = await open(fixture.people[0], coder);
    const group = side.locator("[data-item-tasks]", { hasText: first });
    await group.waitFor().catch(() => undefined);
    equal("tasks-under-its-name", await group.locator("ul > li").count(), 2, "the coder's tasks under the issue's name");
    await shoot(side, "a-tasks-by-item");
    await side.context().close();
    letGo();
    const done = await until(() => state(main), (now) => now === "Done", 90_000);
    equal("done", done, "Done", "the same page once the work is finished");
    check("no-reload", await never(), "the page was loaded once");
    equal("criteria", await item(main).getByRole("img", { name: "Met", exact: true }).count(), fixture.criteria.length, "how many criteria the page says are met");
    await shoot(main, "a-done");
    evidence(`"${first}": ${running}, then ${done}`);
  })
  .leg("b", "its question shows in the lead's chat and on its page, and an answer in either clears both", async (ctx: Leg) => {
    const { main, hold, add, asks, item, card, until, open, lead, shoot, equal, check, evidence } = ctx;
    hold();
    at = await add(main, second);
    await until(() => ctx.state(main), (now) => now === "In progress");
    const chat = (ctx.pages.shared = await open(fixture.people[0], lead));
    const onPage = (question: Question) => item(main).getByRole("button", { name: question.options[1], exact: true });
    await asks(main, fromCard);
    await onPage(fromCard).waitFor();
    const shown = await until(() => card(chat, second).innerText(), (now) => now.includes(fromCard.text), 15_000);
    check("question-shows-in-the-chat", shown !== undefined, `the chat's card reads ${JSON.stringify(shown)}`);
    if (shown === undefined) return;
    for (const width of [undefined, 390]) for (const dark of [false, true]) {
      const name = `${width ?? 1280}-${dark ? "dark" : "light"}`;
      for (const [what, path] of [["item", at], ["chat", lead]] as const) {
        const page = await open(fixture.people[0], path, { width, dark });
        await page.getByText(fromCard.text).first().waitFor();
        if (what === "item" && width === undefined) await pickList(page, "Work");
        await shoot(page, `b-${what}-${name}`);
        await page.context().close();
      }
    }
    await card(chat, second).getByRole("button", { name: fromCard.options[0], exact: true }).click();
    check("answered-in-the-chat", (await until(() => onPage(fromCard).count(), (now) => now === 0)) === 0, "the question is gone from the page");
    await asks(main, fromPage);
    await card(chat, second).getByText(fromPage.text).waitFor();
    await onPage(fromPage).click();
    check("answered-on-the-page", (await until(() => card(chat, second).count(), (now) => now === 0)) === 0, "the card is gone from the chat");
    evidence(`"${fromCard.text}" from the chat, "${fromPage.text}" from the page`);
    equal("still-runs", await ctx.holder(main), "You have it", "who has it after both answers");
  })
  .leg("c", "Stop leaves it where it was, and Take over by another user shows their name", async (ctx: Leg) => {
    const { main, bob, item, state, holder, until, open, shoot, equal, evidence } = ctx;
    const was = await state(main);
    const steps = () => item(main).locator('[data-milestone][aria-current="step"]').evaluateAll((all) => all.map((each) => each.getAttribute("data-milestone")));
    const milestone = await steps();
    await item(main).getByRole("button", { name: "Stop", exact: true }).click();
    equal("nobody-has-it", await until(() => holder(main), (now) => now === "Nobody has it"), "Nobody has it", "who has it once it's stopped");
    equal("keeps-its-milestone", [await state(main), await steps()], [was, milestone], "where it is once it's stopped");
    await item(main).getByRole("button", { name: "Start", exact: true }).click();
    await until(() => holder(main), (now) => now === "You have it");
    const theirs = await open(bob, at);
    await item(theirs).getByRole("button", { name: "Take over" }).click();
    await theirs.getByRole("dialog").getByText(fixture.goal).waitFor();
    await shoot(theirs, "c-take-over");
    await theirs.getByRole("dialog").getByRole("button", { name: "Take over" }).click();
    equal("their-name", await until(() => holder(main), (now) => now === `${bob} has it`), `${bob} has it`, "who has it on the first user's page");
    await shoot(main, "c-taken-over");
    evidence(`stopped at ${JSON.stringify(milestone)}, then ${bob}'s`);
  })
  .leg("d", "a stranger's pull request shows only under Observed", async (ctx: Leg) => {
    const { app, main, alice, stranger, until, shoot, equal, check, evidence } = ctx;
    // What an event on a repository the app watches leads to.
    const sent = await app.as(alice).flow(NOTICER).send("notice", { type: "pull-request", key: `github.com/acme/api/${stranger.n}` }, { sessionId: oneOffSessionId() });
    const heard = await sent.result({ timeoutMs: WAIT });
    if (heard.status !== "completed") throw new Error(`setup: the noticer ended ${heard.status}: ${JSON.stringify(heard.error)}`);
    await pickList(main, "Work");
    const list = main.locator("[data-work-list]");
    const fold = list.getByRole("button", { name: /^Observed/ });
    await fold.waitFor();
    const named = list.getByText(stranger.title);
    equal("not-in-the-list", await named.count(), 0, "the list with Observed folded");
    await fold.click();
    check("under-observed", (await until(() => named.count(), (now) => now === 1)) === 1, "it's there once Observed is open");
    await shoot(main, "d-observed");
    evidence(`#${stranger.n} ${stranger.title}`);
  })
  .run();
