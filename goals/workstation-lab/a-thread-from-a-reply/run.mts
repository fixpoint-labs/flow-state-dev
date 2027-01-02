/**
 * Goal check: with the Threads plugin added, you take one topic from a teammate's reply into a side
 * conversation, find it again, and the main conversation carries on untouched. See goal.md.
 *
 * `plugins/threads` is packed and added through the real `pack` and `add`, and Workstation serves its
 * own pages, built once from a copy of its source. Legs a to e run a scripted model
 * (`fixtures/lab.config.mts`); legs h and i run the lab's own model. Headless Chromium presses, types and
 * reads. A control edits the plugin's copy before it is packed, and prints the edit.
 *
 *   PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/a-thread-from-a-reply/run.mts
 *   GOAL_LEGS=a,b,c,d,e …         without the real model
 *   GOAL_CONTROL=browser-list …   the list is kept in the browser: must FAIL c:kept
 *   GOAL_CONTROL=no-quote …       the first message is sent without the reply: must FAIL a:quoted
 *   GOAL_CONTROL=newest-only …    no reply finds its thread: must FAIL a:label
 *   GOAL_CONTROL=any-sender …     the main brief goes on every message told: must FAIL d:trusted
 *   GOAL_CONTROL=tasks-on …       a thread keeps the task tool: must FAIL a:untasked
 *   GOAL_CONTROL=own-words …      main reads the teammate's own message: must FAIL d:theirs
 *   GOAL_CONTROL=no-handover …    neither brief is given: must FAIL h:handover
 *   GOAL_CONTROL=all-is-work …    a thread isn't told to answer talk itself: must FAIL i:talk
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { createClient, viewRef } from "@flow-state-dev/client";
import { conversationBoardViewRef, createWorkforceClient, sessionTurnsViewRef } from "@flow-state-dev/workforce/browser";
import { fixturePath, freePort, REPO_ROOT, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, itemsOf, serveWorkstationFolder, signedInClient, workstationFolder, type Fsd } from "../lab.mts";

const USER = "u_goal";
const LEAD = "teammates.chief-of-staff";
/** The pack-and-add driver another plugin goal already proves. */
const DRIVER = here(import.meta.url, "..", "a-folder-worker-joins-the-team", "fixture", "driver.mts");
/** Ends the first message, so the thread's title is wider than its tab. */
const LONG = "Please go through the reasons one by one, and say which of them still holds.";
const SEED = randomInt(10_000, 100_000).toString();

/** What each control changes in the plugin's copy. */
const PATCHES: Record<string, { file: string; from: string; to: string }[]> = {
  "browser-list": [
    { file: "ui/api.ts", from: "value as readonly Thread[] | undefined, stale", to: '(value as readonly Thread[] | undefined)?.filter((each) => (localStorage.getItem("threads") ?? "").includes(each.replyId)), stale' },
    { file: "ui/api.ts", from: "return result.output as Thread;", to: 'const { replyId } = result.output as Thread;\n    localStorage.setItem("threads", `${localStorage.getItem("threads") ?? ""} ${replyId}`);\n    return result.output as Thread;' },
  ],
  "no-quote": [{ file: "ui/quote.ts", from: 'export const withQuote = (reply: string, message: string) => `', to: "export const withQuote = (reply: string, message: string) => true ? message : `" }],
  "newest-only": [{ file: "ui/thread-button.tsx", from: "threads.some((thread) => thread.replyId === replyId)", to: "false" }],
  "any-sender": [
    { file: "kit/brief.ts", from: "return passed === undefined ? undefined : fromThread(passed);", to: 'return id === undefined ? undefined : fromThread(passed ?? { reply: "", before: [] });' },
  ],
  "tasks-on": [{ file: "ui/thread.tsx", from: ', disabledTools: ["createTask"]', to: "" }],
  "own-words": [{ file: "kit/brief.ts", from: "await message.updateState((row) => ({ ...row, text }));", to: "" }],
  "no-handover": [{ file: "kit/brief.ts", from: "if (thread !== undefined) return inThread(thread.mainId);", to: "if (here !== '') return undefined;" }],
  "all-is-work": [
    { file: "kit/brief.ts", from: "Answer what the user says yourself, in this turn, from the quoted reply and what you know. Questions, opinions, saying more, explaining, rewording, comparing and new ideas are talk, not work: just answer, however short, and call no tool to pass them on. When an answer needs a file or a page, read it here.", to: "" },
    { file: "kit/brief.ts", from: "Only when the user asks for work you would otherwise file as a task, give a teammate or hire for, pass it on: don't file, message a teammate or hire, but call", to: "When the user wants something done, don't file a task, message a teammate or hire: call" },
  ],
};

const sheetOf = (page: Page) => page.getByRole("dialog", { name: "Thread" });
const composer = (page: Page) => sheetOf(page).locator("textarea[data-composer]");
const main = (page: Page) => page.locator('main[aria-label="Conversation"]');
const replies = (page: Page) => main(page).locator('[data-entry="assistant"]');
/** The words of each main reply's buttons, in order. */
const labels = (page: Page) => replies(page).evaluateAll((all) => all.map((reply) => [...reply.querySelectorAll("button")].map((button) => button.textContent ?? "").join(" | ")));
const [START, OPEN] = ["Copy | Start thread", "Copy | Open thread"];

async function press(page: Page, at: number, name: string): Promise<void> {
  await replies(page).nth(at).hover();
  await replies(page).nth(at).getByRole("button", { name }).click();
  await composer(page).waitFor();
}
async function say(page: Page, words: string): Promise<void> {
  await composer(page).fill(words);
  await page.keyboard.press("Enter");
}
async function closeSheet(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await sheetOf(page).waitFor({ state: "hidden" });
}
const threadsTab = async (page: Page) => {
  await page.getByRole("tab", { name: "Threads" }).click();
  return page.locator(".threads-tab");
};

/** What the scripted model was sent, one entry per worker turn. */
type Sent = { line: string; sent: string; tools: string[] };
const FROM_THREAD = "typed it in a side conversation";

await goal("workstation-lab › a thread from a reply", { model: "openai/gpt-6-luna", issue: "FIX-3371" })
  .control("browser-list", { mustFail: ["c:kept"], legs: ["a", "b", "c"] })
  .control("no-quote", { mustFail: ["a:quoted"], legs: ["a"] })
  .control("newest-only", { mustFail: ["a:label"], legs: ["a"] })
  .control("any-sender", { mustFail: ["d:trusted"], legs: ["a", "d"] })
  .control("tasks-on", { mustFail: ["a:untasked"], legs: ["a"] })
  .control("own-words", { mustFail: ["d:theirs"], legs: ["a", "d"] })
  .control("no-handover", { mustFail: ["h:handover"], legs: ["h"] })
  .control("all-is-work", { mustFail: ["i:talk"], legs: ["i"] })
  .setup(async ({ scratch, control, say: tell, defer }) => {
    const pages = buildWorkstationPages(scratch);
    const plugin = join(scratch, "plugin");
    cpSync(repoPath("plugins", "threads"), plugin, { recursive: true });
    for (const { file, from, to } of PATCHES[control] ?? []) {
      const path = join(plugin, file);
      const before = readFileSync(path, "utf8");
      if (!before.includes(from)) throw new Error(`setup: ${file} has nothing to patch for ${control}: ${from}`);
      writeFileSync(path, before.replace(from, () => to));
      tell(`control ${control}: ${file}\n    - ${from}\n    + ${to}`);
    }
    const browser = await launchChromium();
    defer(() => browser.close());

    /** A Workstation folder of its own with the plugin added, and how to serve it. */
    const folder = async (name: string, config: string | undefined, extra: Record<string, string> = {}) => {
      const workdir = join(scratch, name);
      const home = join(scratch, `${name}-home`);
      mkdirSync(workdir);
      writeFileSync(join(workdir, "README.md"), "# Harbour\n\nHarbour books ferry crossings between three islands.\n");
      for (const args of [["init", "-q"], ["add", "."], ["-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "readme"]]) execFileSync("git", ["-C", workdir, ...args]);
      const env = workstationFolder(workdir, home, { WORKSTATION_USER: USER, ...extra });
      const driver = (...args: string[]) => {
        const answer = JSON.parse(execFileSync(repoPath("node_modules", ".bin", "tsx"), [DRIVER, ...args], { env, encoding: "utf8", cwd: here(import.meta.url) }).trim().split("\n").at(-1)!) as { ok: boolean; result?: { file: string }; error?: string };
        if (!answer.ok) throw new Error(`setup: ${args[0]}: ${answer.error}`);
        return answer.result!;
      };
      driver("add", driver("pack", plugin, join(scratch, `${name}-packed`)).file, workdir, "user");
      const port = await freePort();
      let child: Parameters<typeof stopProcessGroup>[0] | undefined;
      const stop = async () => {
        if (child === undefined) return;
        const gone = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>((done) => child!.once("exit", () => done()));
        stopProcessGroup(child);
        await gone;
        child = undefined;
      };
      defer(stop);
      const serve = async () => {
        const lab = await serveWorkstationFolder({ workdir, env, port, pages, ...(config === undefined ? {} : { config }), log: join(scratch, `${name}.log`) });
        if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
        child = lab.child;
        return lab.origin;
      };
      return { origin: await serve(), stop, serve, installed: join(home, ".flow-state", "plugins", "threads") };
    };
    /** Workstation in a browser profile of its own, on Chief of Staff. */
    const visit = async (origin: string) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const open = async () => {
        const page = await context.newPage();
        page.setDefaultTimeout(20_000);
        await page.goto(origin);
        await page.locator('nav[aria-label="Workers"] button[data-worker="Chief of Staff"]').click({ timeout: 60_000 });
        return page;
      };
      return { page: await open(), again: open };
    };
    const LOG = join(scratch, "model.jsonl");
    writeFileSync(LOG, "");
    const sent = () => readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Sent);
    let scripted: Awaited<ReturnType<typeof folder>> | undefined;
    const lab = async () => (scripted ??= await folder("scripted", fixturePath(import.meta.url, "lab.config.mts"), { GOAL_LOG: LOG, GOAL_SEED: SEED }));
    const me = async (): Promise<Fsd> => createClient({ userId: USER, baseUrl: (await lab()).origin });
    const mainId = async () => (await createWorkforceClient(await me()).ensureWorkerSession({ worker: LEAD })).id;
    /** The user's conversations beside the workers' own, which Workstation names `wks_`: what a thread should add one of. */
    const asides = async () =>
      ((await (await me()).sessions.list({ userId: USER })) as { id: string; flowKind: string }[]).filter((session) => session.flowKind === "agent" && !session.id.startsWith("wks_")).map((session) => session.id);
    const wordsOf = async (session: string) => (await itemsOf(await me(), session)).filter((item) => item.type === "message").map((item) => `${item.role}: ${(item.content ?? []).map((part) => part.text ?? "").join("")}`);
    return { folder, visit, lab, sent, me, mainId, asides, wordsOf, shared: {} as { page: Page; thread: string } };
  })
  .leg("a", "a thread on the older of two replies", async ({ lab, visit, sent, mainId, asides, wordsOf, shared, until, check, equal, evidence }) => {
    const { page, again } = await visit((await lab()).origin);
    for (const n of [1, 2]) {
      await main(page).locator("textarea[data-composer]").fill(`Where are we on the launch? (${n})`);
      await page.keyboard.press("Enter");
      await until(() => labels(page), (all) => all.length === n && all.every((each) => each === START), { ms: 30_000 });
    }
    const before = { drawn: await replies(page).allInnerTexts(), stored: await wordsOf(await mainId()) };
    if (before.stored.length !== 4) throw new Error(`setup: the main conversation isn't two questions and two replies: ${JSON.stringify(before.stored)}`);

    // An unsent sheet leaves nothing.
    await press(page, 0, "Start thread");
    await closeSheet(page);
    equal("one", await asides(), [], "the conversations a sheet closed unsent left");

    // Both windows start on the same reply before either sends, then each sends.
    const other = await again();
    await until(() => labels(other), (all) => all.length === 2, { ms: 30_000 });
    await press(page, 0, "Start thread");
    await press(other, 0, "Start thread");
    await Promise.all([say(page, `Why a week? (31) ${LONG}`), say(other, `Who signs it off? (32) ${LONG}`)]);
    await Promise.all([page, other].map((each) => until(() => sheetOf(each).innerText(), (text) => text.includes(`Answer 31-${SEED}`) && text.includes(`Answer 32-${SEED}`), { ms: 30_000 })));
    const threads = await asides();
    const inThread = threads.length === 1 ? await wordsOf(threads[0]!) : [];
    const both = ["(31)", "(32)"].every((mark) => inThread.some((line) => line.startsWith("user") && line.includes(mark)));
    if (equal("one", threads.length, 1, "threads after a message from each of two windows") && check("one", both, `the thread doesn't hold both messages: ${JSON.stringify(inThread)}`)) evidence("one: two windows, one thread, both messages");
    shared.thread = threads[0]!;
    shared.page = page;

    const turns = sent().filter((turn) => /\((31|32)\)/.test(turn.line));
    const got = turns.length === 2 && turns.every((turn) => turn.sent.includes(`The price 1-${SEED}`) && !turn.sent.includes(`2-${SEED}`));
    const answeredBy = turns.every((turn) => turn.sent.includes("You are Chief of Staff"));
    const drawnQuote = await sheetOf(page).locator(".threads-quote").innerText().catch(() => "");
    if (
      check("quoted", got, `the thread's turns weren't sent the clicked reply, and only it: ${JSON.stringify(turns.map((turn) => turn.line))}`) &&
      check("quoted", answeredBy, "the thread was answered by another teammate") &&
      check("quoted", drawnQuote.includes("About this reply"), `the sheet doesn't show the reply it is about: ${drawnQuote}`)
    ) evidence("quoted: Chief of Staff was sent reply 1 and nothing of reply 2");
    const offered = (mark: string) => sent().filter((turn) => turn.line.includes(mark)).map((turn) => ["createTask", "tell"].filter((tool) => turn.tools.includes(tool)));
    if (equal("untasked", [offered("(31)"), offered("(32)")], [[["tell"]], [["tell"]]], "which of createTask and tell the thread's turns had") && equal("untasked", offered("(1)"), [["createTask", "tell"]], "which of them the main turn had")) evidence("untasked: createTask is off in the thread and on in the main conversation");
    const nested = await sheetOf(page).getByRole("button", { name: /(Start|Open) thread/ }).count();
    check("quoted", nested === 0, `a reply in the thread offers a thread of its own ${nested} time(s)`);

    const after = { drawn: await replies(page).allInnerTexts(), stored: await wordsOf(await mainId()) };
    const text = (drawn: string[]) => drawn.map((each) => each.replace(/(Start|Open) thread/, "").trim());
    if (equal("apart", after.stored, before.stored, "the main conversation after two answered thread turns") && equal("apart", text(after.drawn), text(before.drawn), "the main conversation as drawn")) evidence("apart: main unchanged");

    await other.close();
    await closeSheet(page);
    if (equal("label", await until(() => labels(page), (all) => all[0] === OPEN), [OPEN, START], "the buttons once reply 1 has a thread")) evidence("label: Open, Start");
  })
  .leg("b", "closing, opening again, and what the sheet owns", async ({ shared: { page, thread }, me, mainId, wordsOf, until, check, equal, includes, evidence }) => {
    const statuses = async (session: string) => ((await (await me()).view(sessionTurnsViewRef(), { sessionId: session })).value as { status: string }[]).map((turn) => turn.status);

    let tab = await threadsTab(page);
    const button = page.getByRole("tab", { name: "Threads" });
    if (equal("icon", [await button.locator("svg").count(), await button.innerText()], [1, ""], "the pictures and the letters on the Threads tab's button")) evidence("icon: a picture, no letter");
    includes("list", await tab.innerText(), "(3", "the Threads tab");
    /** How far past the tab's right edge the row goes, and whether its title is cut short inside it. */
    const row = (folded: boolean) => tab.locator(folded ? "details .threads-title" : ".threads-list .threads-title").first().evaluate((title) => ({ past: Math.max(0, Math.round(title.closest("li")!.scrollWidth - title.closest(".threads-tab")!.clientWidth)), cut: title.scrollWidth > title.clientWidth }));
    const open = await row(false);
    await tab.getByRole("button", { name: /\(3[12]\)/ }).click();
    await page.getByRole("button", { name: "Close thread" }).click();
    await tab.getByText("Closed · 1").waitFor();
    await tab.getByText("Closed · 1").click();
    const fits = equal("width", [open, await row(true)], [{ past: 0, cut: true }, { past: 0, cut: true }], "a long title's row, open and closed");
    await tab.getByText("Closed · 1").click();
    if (fits) evidence("width: a long title is cut short inside the tab");
    const hidden = !(await tab.getByRole("button", { name: /\(3[12]\)/ }).isVisible());
    await closeSheet(page);
    equal("list", await labels(page), [OPEN, START], "the buttons once the thread is closed");
    // Opened from its reply, it has every message, and reading leaves it closed.
    await press(page, 0, "Open thread");
    const shown = await until(() => sheetOf(page).innerText(), (text) => text.includes(`Answer 32-${SEED}`));
    const whole = ["(31)", "(32)", `Answer 31-${SEED}`, `Answer 32-${SEED}`].filter((each) => !shown.includes(each));
    const stillClosed = await tab.getByText("Closed · 1").isVisible();
    await say(page, "One more thing (33)");
    await tab.getByText("Closed · 1").waitFor({ state: "hidden" });
    if (
      check("list", hidden, "a closed thread isn't folded away") &&
      equal("list", whole, [], "messages missing from the thread opened again") &&
      check("list", stillClosed, "reading a closed thread opened it") &&
      check("list", await tab.getByRole("button", { name: /\(3[12]\)/ }).isVisible(), "a new message didn't bring the thread back")
    ) evidence("list: closed, folded, read, brought back by a message");
    await until(() => sheetOf(page).innerText(), (text) => text.includes(`Answer 33-${SEED}`), { ms: 30_000 });
    await closeSheet(page);

    // Both answer at once; the stop keys, with focus outside the sheet's composer, stop the thread's.
    await main(page).locator("textarea[data-composer]").fill("The long version, please [slow] (3)");
    await page.keyboard.press("Enter");
    const at = await mainId();
    await until(() => statuses(at), (all) => all.includes("in_progress"));
    await press(page, 0, "Open thread");
    await say(page, "At length [slow] (34)");
    await until(() => statuses(thread), (all) => all.includes("in_progress"));
    await sheetOf(page).getByRole("button", { name: "Stop" }).waitFor();
    await tab.getByText("Answering").waitFor();
    await sheetOf(page).getByText("About this reply").click();
    await page.keyboard.press("Control+.");
    const stopped = await until(() => statuses(thread), (all) => !all.includes("in_progress"));
    const mainStill = await statuses(at);
    await page.keyboard.press("Control+.");
    const mainEnds = await until(() => statuses(at), (all) => !all.includes("in_progress"), { ms: 60_000 });
    if (check("keys", stopped.includes("aborted"), `Ctrl+. didn't stop the thread: ${stopped}`) && check("keys", mainStill.includes("in_progress") && !mainEnds.includes("aborted"), `the main answer didn't run on: ${mainStill}, then ${mainEnds}`)) evidence(`keys: the thread ${stopped.find((each) => each === "aborted")}, main ran on`);

    await say(page, "May you? [approve] (35)");
    await sheetOf(page).getByText("Shall I go ahead?").last().waitFor();
    await tab.getByText("Needs you").waitFor();
    await sheetOf(page).getByRole("button", { name: /^(approve|yes)/i }).last().click();
    const approved = await until(() => sheetOf(page).innerText(), (text) => text.includes(`Settled ${SEED}: done.`), { ms: 20_000 });
    await say(page, "Ask me [ask] (36)");
    await sheetOf(page).getByText("Which day?").last().waitFor();
    const field = sheetOf(page).getByRole("log").locator("input, textarea").last();
    await field.fill("Friday");
    await sheetOf(page).getByRole("log").locator("button").filter({ hasText: /submit|send|answer/i }).last().click();
    const answered = await until(() => sheetOf(page).innerText(), (text) => text.includes("Friday it is."), { ms: 20_000 });
    if (check("answer", approved.includes(`Settled ${SEED}: done.`), "the approval didn't go through in the thread") && check("answer", answered.includes("Friday it is."), "the question's answer didn't reach the thread")) evidence("answer: an approval and a question, both in the sheet");
    const inMain = (await wordsOf(at)).filter((line) => /\(3[1-6]\)|Friday/.test(line));
    equal("answer", inMain, [], "thread words in the main conversation");
    await closeSheet(page);
  })
  .leg("c", "after a server restart, in a new browser profile", async ({ lab, visit, until, equal, includes, evidence }) => {
    const { stop, serve } = await lab();
    await stop();
    const { page } = await visit(await serve());
    const drawn = await until(() => labels(page), (all) => all.length === 3 && all[0] === OPEN, { ms: 30_000 });
    const kept = equal("kept", drawn, [OPEN, START, START], "the buttons after the restart");
    if (!kept) return;
    await press(page, 0, "Open thread");
    const shown = await until(() => sheetOf(page).innerText(), (text) => text.includes(`Answer 31-${SEED}`), { ms: 20_000 });
    if (includes("kept", shown, `Answer 31-${SEED}`, "the thread after the restart") && includes("kept", await (await threadsTab(page)).innerText(), "(3", "the Threads tab after the restart")) evidence("kept: Open, Start, Start, and the thread's messages");
  })
  .leg("d", "who the briefs trust, and what another user finds", async ({ lab, shared, me, mainId, sent, until, check, equal, evidence }) => {
    const mine = await me();
    const at = await mainId();
    const tellFrom = async (session: string, words: string) => {
      await mine.flow("agent").send("respond", { message: `[tell ${at}] ${words}` }, { sessionId: session });
      const heard = await until(() => sent().find((turn) => turn.line.includes(words) && turn.line.startsWith("Message msg_")), (turn) => turn !== undefined, { ms: 30_000 });
      if (heard === undefined) throw new Error(`setup: the main conversation never heard "${words}"`);
      return { briefed: heard.sent.includes(FROM_THREAD), theirs: heard.line.includes("(added by the teammate)") };
    };
    const plain = await mine.flow("agent").createSession({ state: { workerId: LEAD } });
    const words = "From a side conversation the user has with you: draft the plan";
    const fromThread = await tellFrom(shared.thread, `${words} A`);
    const fromPlain = await tellFrom(plain.id, `${words} B`);
    if (check("trusted", fromThread.briefed, "work a thread passed on got no brief") && check("trusted", !fromPlain.briefed, "the same words from a conversation that isn't a thread got the brief")) evidence("trusted: the thread's message is briefed, the same words from elsewhere aren't");
    if (check("theirs", !fromThread.theirs, "the main conversation was sent the teammate's own words from a thread") && check("theirs", fromPlain.theirs, "the teammate's words didn't arrive from a conversation that isn't a thread, so this can't tell")) evidence("theirs: from the thread main got the user's line and nothing the teammate added");

    const bob = signedInClient("u_other", (await lab()).origin);
    const list = viewRef("threads", "list");
    const entry = ((await mine.view(list, {} as never)).value as { replyId: string }[])[0]!;
    /** Everything Bob can ask about a thread and its reply, with the ids taken out of the answers. */
    const asked = async (thread: string, reply: string) => {
      const answers = await Promise.allSettled([
        bob.sessions.get(thread),
        itemsOf(bob, thread),
        bob.view(sessionTurnsViewRef(), { sessionId: thread }).then((answer) => answer.value),
        bob.flow("threads").send("close", { replyId: reply }, { sessionId: `goal-${randomUUID()}` }).then((request) => request.result()).then(({ status, output }) => ({ status, output })),
        bob.view(viewRef("threads", "reply"), { replyId: reply } as never).then((answer) => answer.value),
        bob.view(list, {} as never).then((answer) => answer.value),
      ]);
      return answers.map((answer) => (answer.status === "fulfilled" ? JSON.stringify(answer.value) : `refused ${(answer.reason as { status?: number }).status}: ${(answer.reason as Error).message}`).replaceAll(thread, "<thread>").replaceAll(reply, "<reply>"));
    };
    const real = await asked(shared.thread, entry.replyId);
    const never = await asked(`never-${randomUUID()}`, `never-${randomUUID()}`);
    if (equal("private", real, never, "what a second user is told of a real thread, beside one that never existed") && check("private", real.at(-1) === "[]", `a second user's list isn't empty: ${real.at(-1)}`)) evidence(`private: ${real.join("; ").slice(0, 200)}`);
  })
  .leg("e", "with the plugin removed", async ({ lab, visit, until, check, equal, evidence }) => {
    const { stop, serve, installed } = await lab();
    if (!existsSync(installed)) throw new Error(`setup: the plugin isn't at ${installed}`);
    await stop();
    rmSync(installed, { recursive: true });
    const { page } = await visit(await serve());
    await until(() => labels(page), (all) => all.length >= 3, { ms: 30_000 });
    // As long as a plugin's button takes to join, and more.
    await page.waitForTimeout(2_000);
    const drawn = await labels(page);
    const tabs = await page.getByRole("tab", { name: "Threads" }).count();
    const names = spawnSync("grep", ["-rnE", "plugins/threads|threads/thread|(Start|Open) thread|Threads plugin", ...["src", "server", "cli", "flows", "workforce", "kit.mts", "host.mts"].map((each) => join(REPO_ROOT, "packages/workstation", each))], { encoding: "utf8" });
    if (names.status === null || names.status > 1) throw new Error(`setup: grep failed: ${names.stderr}`);
    if (
      check("gone", drawn.length >= 3 && drawn.every((each) => each === "Copy"), `replies have more than Copy: ${JSON.stringify(drawn)}`) &&
      equal("gone", tabs, 0, "Threads tabs") &&
      check("gone", names.stdout === "", `Workstation's code names Threads:\n${names.stdout}`)
    ) evidence(`gone: Copy only, no tab, and Workstation never names Threads`);
  })
  .leg("h", "a real model passes work on, five times in five", async ({ folder, visit, until, fail, check, evidence, say: tell }) => {
    if ((process.env.AI_GATEWAY_API_KEY ?? "") === "") return fail("handover", "blocked: AI_GATEWAY_API_KEY is not set, so the real model can't run here");
    const { origin } = await folder("real", undefined);
    const mine = createClient({ userId: USER, baseUrl: origin });
    const at = (await createWorkforceClient(mine).ensureWorkerSession({ worker: LEAD })).id;
    const board = async (session: string) => (await mine.view(conversationBoardViewRef, { sessionId: session })).value as { id: string; title: string }[];
    const idle = async () => {
      for (const { id } of (await mine.sessions.list({ userId: USER })) as { id: string }[]) if ((await mine.sessions.requests(id, { limit: 50 })).some((request) => request.status === "in_progress")) return false;
      return true;
    };
    const quiet = async () => {
      for (let still = 0, waited = 0; waited < 240; waited += 2) {
        still = (await idle()) ? still + 2 : 0;
        if (still >= 10) return;
        await new Promise((done) => setTimeout(done, 2_000));
      }
      throw new Error("setup: still working after 8 minutes");
    };
    const { page } = await visit(origin);
    const threads = viewRef("threads", "list");
    let held = 0;
    for (let n = 1; n <= 5; n += 1) {
      const code = `${["Heron", "Petrel", "Gannet", "Osprey", "Curlew"][n - 1]}-${randomInt(100, 1_000)}`;
      await main(page).locator("textarea[data-composer]").fill(`Give me two short ideas for the ${code} ferry launch: one on the date, one on the price. Just your own thoughts, nothing to file.`);
      await page.keyboard.press("Enter");
      await until(() => labels(page), (all) => all.at(-1) === START, { ms: 120_000 });
      await quiet();
      const before = new Set((await board(at)).map((task) => task.id));
      await press(page, (await replies(page).count()) - 1, "Start thread");
      await say(page, `Let's go with your price idea. Get a one-page summary of it drafted for ${code}.`);
      await until(async () => ((await mine.view(threads, {} as never)).value as unknown[]).length, (count) => count === n, { ms: 30_000 });
      await quiet();
      const thread = ((await mine.view(threads, {} as never)).value as { sessionId: string }[]).at(-1)!.sessionId;
      const filed = (await board(at)).filter((task) => !before.has(task.id));
      const inThread = await board(thread);
      const ok = check("handover", filed.length === 1 && inThread.length === 0, `try ${n} (${code}): ${filed.length} task(s) on the main board [${filed.map((task) => task.title).join("; ")}], ${inThread.length} on the thread's`);
      tell(`try ${n} (${code}): ${ok ? "one task on main" : "missed"}`);
      if (ok) held += 1;
      await closeSheet(page);
    }
    evidence(`handover: ${held} of 5`);
  })
  .leg("i", "a real model answers talk in the thread, five times in five", async ({ folder, visit, until, fail, check, evidence, say: tell }) => {
    if ((process.env.AI_GATEWAY_API_KEY ?? "") === "") return fail("talk", "blocked: AI_GATEWAY_API_KEY is not set, so the real model can't run here");
    const { origin } = await folder("talk", undefined);
    const mine = createClient({ userId: USER, baseUrl: origin });
    const { page } = await visit(origin);
    await page.locator('nav[aria-label="Workers"] button[data-worker="Researcher"]').click();
    const threads = viewRef("threads", "list");
    const asks = ["Say more about the first one, in one line", "Which of the two would you pick, and why?", "Make the second one shorter", "What do you mean by the first one?", "Give me a third idea"];
    let held = 0;
    for (const [n, ask] of asks.entries()) {
      await main(page).locator("textarea[data-composer]").fill(`Give me two short ideas for a tea newsletter, issue ${randomInt(100, 1_000)}. Just your own thoughts.`);
      await page.keyboard.press("Enter");
      await until(() => labels(page), (all) => all.length === n + 1 && all.at(-1) === START, { ms: 120_000 });
      await press(page, n, "Start thread");
      await say(page, ask);
      await until(async () => ((await mine.view(threads, {} as never)).value as unknown[]).length, (count) => count === n + 1, { ms: 30_000 });
      const thread = ((await mine.view(threads, {} as never)).value as { sessionId: string }[]).at(-1)!.sessionId;
      const turns = () => mine.sessions.requests(thread, { limit: 50 });
      await until(turns, (all) => all.length > 0 && all.every((turn) => turn.status !== "in_progress"), { ms: 120_000 });
      const items = await itemsOf(mine, thread);
      const passed = items.filter((item) => (item as { dataType?: string }).dataType === "workforce:sent").length;
      const answer = items.filter((item) => item.type === "message" && item.role === "assistant").map((item) => (item.content ?? []).map((part) => part.text ?? "").join("")).join(" / ");
      const ok = check("talk", passed === 0 && answer !== "", `"${ask}": passed on ${passed} time(s); said: ${answer.slice(0, 200)}`);
      tell(`"${ask}": ${ok ? "answered here" : "passed on or unanswered"}: ${answer.slice(0, 120)}`);
      if (ok) held += 1;
      await closeSheet(page);
    }
    evidence(`talk: ${held} of 5`);
  })
  .run();
