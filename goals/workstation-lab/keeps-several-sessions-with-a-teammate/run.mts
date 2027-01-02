/**
 * Goal: a person keeps several sessions with one teammate: each has its own history, a name, and a
 * place to be found, closed or not, and whatever waits on them says which session it is in. See goal.md.
 *
 * Real host, real browser, scripted model (`lab.config.mts`). Workstation's pages are built from a copy
 * of the package's source; a control's patch lands only in that copy, and is printed. Every step goes
 * through the page. What the model was handed for each line is read from the file it writes.
 *
 * Signals: a:apart · a:switched · a:named · a:pinned · a:found · a:waits · a:linked · a:direct (goal.md says each)
 *
 * Controls:
 *   GOAL_CONTROL=one-conversation       New session opens the main one: must FAIL a:apart and a:switched
 *   GOAL_CONTROL=name-from-latest-line  every line renames its session: must FAIL a:named
 *   GOAL_CONTROL=pins-the-teammate      a session's Pin pins its teammate: must FAIL a:pinned
 *   GOAL_CONTROL=latest-few             only the latest few are ever listed: must FAIL a:found
 *   GOAL_CONTROL=close-deletes          Close deletes the session: must FAIL a:found
 *   GOAL_CONTROL=watch-only-main        only the main session's waits are marked: must FAIL a:waits
 *   GOAL_CONTROL=link-opens-main        a task's address opens the main session: must FAIL a:linked
 *   GOAL_CONTROL=sessions-for-everyone  a direct report offers sessions too: must FAIL a:direct
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/keeps-several-sessions-with-a-teammate/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of the list and of the menu.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { errorText } from "@flow-state-dev/core/helpers";
import { fixturePath, freePort, loadFixture, REPO_ROOT, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, openTeammate, serveWorkstationFolder, teammateEntry, workstationFolder, type PagePatch } from "../lab.mts";

type Worker = { id: string; name: string; says: string };
const { sessions: MINE, direct: DIRECT, plugin: PLUGINS } = loadFixture<Record<"sessions" | "direct" | "plugin", Worker>>(import.meta.url, "workers.json");
/** Each control's edit to the page. */
const PATCHES: Record<string, PagePatch[]> = {
  "one-conversation": [{ file: "src/lib/sessions.ts", from: "return (await workforce.startSession(worker)).id;", to: "return (await listedNow(worker)).find((s) => s.isDefault)!.id;", why: "New session opens the teammate's one conversation" }],
  "name-from-latest-line": [{ file: "src/components/Conversation.tsx", from: "await calls.send(sessionId, text, attachments);", to: 'await calls.send(sessionId, text, attachments);\n          await fetch(`/api/flows/sessions/${sessionId}/metadata`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: text }) });', why: "every line gives its session its name" }],
  "pins-the-teammate": [{ file: "src/components/WorkersList.tsx", from: "onTogglePin={onTogglePin}\n            onSeen", to: "onTogglePin={() => onTogglePin(w.id)}\n            onSeen", why: "a session's Pin pins its teammate" }],
  "latest-few": [{ file: "src/lib/sessions.ts", from: "waitsOnYou(s.id));\n  const latest", to: "waitsOnYou(s.id)).slice(0, LATEST + 1);\n  const latest", why: "only the latest few are listed, Show all or not" }],
  "close-deletes": [{ file: "src/lib/sessions.ts", from: "workforce.closeSession(sessionId)", to: "client.sessions.delete(sessionId)", why: "Close deletes the session" }],
  "watch-only-main": [{ file: "src/components/WorkersList.tsx", from: "const isIts = (id: string) => id === mainId || listed?.some((s) => s.id === id) === true;", to: "const isIts = (id: string) => id === mainId;", why: "only the main session's waits are marked" }],
  "link-opens-main": [{ file: "src/components/App.tsx", from: "const session = owner === undefined ? mains[worker] : named.session;", to: "const session = mains[worker];", why: "an address opens the teammate's main session" }],
  "sessions-for-everyone": [
    { file: "src/components/WorkersList.tsx", from: 'const offers = listOf(worker) === "sessions";', to: "const offers = true;", why: "every teammate has a list of sessions" },
    { file: "src/components/SessionMenu.tsx", from: 'const offers = listOf(worker) === "sessions";', to: "const offers = true;", why: "every teammate has a session menu" },
  ],
};
/** How many open sessions *Found* is graded on, the main one included. */
const MANY = 12;
const WAIT = 20_000;

/** A word no earlier run used. */
const fresh = (kind: "w" | "t" | "n") => `${kind}-${randomBytes(4).toString("hex")}`;

function writeWorker(workers: string, { id, name, says }: Worker): void {
  mkdirSync(join(workers, id), { recursive: true });
  writeFileSync(join(workers, id, "WORKER.md"), `---\nname: ${name}\ndescription: Works at the quay as ${id}.\nuserSession: ${says}\ndelegates: all\n---\n\nYou are ${name}.\n`);
}

const nav = 'nav[aria-label="Workers"]';
const composer = (page: Page) => page.locator("textarea[data-composer]");
const onScreen = (page: Page) => composer(page).getAttribute("data-session-id");
const conversation = (page: Page) => page.getByRole("main", { name: "Conversation" });
const listOf = (page: Page, name: string) => page.locator(`${nav} [data-sessions-of="${name}"]`);
const entry = (page: Page, session: string) => page.locator(`${nav} [data-session="${session}"]`);

/** 1 while `session` is among `name`'s open ones, 0 while it isn't. */
const listed = (page: Page, name: string, session: string) => listOf(page, name).getByRole("list", { name: `${name}'s sessions`, exact: true }).locator(`[data-session="${session}"]`).count();

/** Resolves once `session` is the one written in. */
const opened = (page: Page, session: string) => page.locator(`textarea[data-composer][data-session-id="${session}"]`).waitFor({ timeout: WAIT });

/** Send `line` in the open session, and wait for its answer; the word it carried. */
async function say(page: Page, line = ""): Promise<string> {
  const word = fresh("w");
  await composer(page).fill(`${line} ${word}`.trim());
  await composer(page).press("Enter");
  await conversation(page).getByText(`Heard ${word}.`).first().waitFor({ timeout: WAIT });
  return word;
}

/** *New session with* `name`, from the sidebar; the id of the one it opens. */
async function start(page: Page, name: string): Promise<string> {
  const before = await onScreen(page);
  await page.locator(nav).getByRole("button", { name: `New session with ${name}` }).click();
  // Under a control it may open the one already on screen: what it opened is graded, not awaited.
  await page.waitForFunction((had) => document.querySelector("textarea[data-composer]")?.getAttribute("data-session-id") !== had, before, { timeout: 4_000 }).catch(() => undefined);
  return (await onScreen(page))!;
}

/** The composer's session menu, opened. */
async function menu(page: Page) {
  await page.locator("[data-session-menu]").click();
  const open = page.getByRole("menu");
  await open.waitFor({ timeout: WAIT });
  return open;
}

/** Pick a session by what ⌘K finds for `words`. */
async function findByName(page: Page, words: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Switch to a teammate" }).fill(words);
  await page.getByRole("option", { name: words }).first().click({ timeout: WAIT });
}

const reload = async (page: Page, name: string) => {
  await page.reload();
  await teammateEntry(page, name).waitFor({ state: "attached", timeout: 60_000 });
  await composer(page).waitFor({ timeout: 60_000 });
};
const shot = async (page: Page, name: string) => {
  if (process.env.GOAL_SHOTS !== undefined) await page.screenshot({ path: join(process.env.GOAL_SHOTS, `${name}.png`) });
};

await goal("workstation-lab › it keeps several sessions with a teammate", { model: "scripted", issue: "FIX-3168" })
  // With one conversation there is no second session for any other signal to be about.
  .control("one-conversation", { mustFail: ["a:apart", "a:switched"], alsoRed: ["a:named", "a:pinned", "a:found", "a:waits", "a:linked", "a:direct"] })
  .control("name-from-latest-line", { mustFail: ["a:named"] })
  .control("pins-the-teammate", { mustFail: ["a:pinned"] })
  .control("latest-few", { mustFail: ["a:found"] })
  .control("close-deletes", { mustFail: ["a:found"], alsoRed: ["a:waits", "a:linked"] })
  .control("watch-only-main", { mustFail: ["a:waits"], alsoRed: ["a:linked"] })
  .control("link-opens-main", { mustFail: ["a:linked"] })
  .control("sessions-for-everyone", { mustFail: ["a:direct"] })
  .setup(async ({ scratch, control, say: print, defer }) => {
    const pages = buildWorkstationPages(scratch, PATCHES[control], print);
    const workdir = join(scratch, "folder");
    const gates = join(scratch, "gates");
    const callsFile = join(scratch, "calls.ndjson");
    mkdirSync(gates, { recursive: true });
    const env = workstationFolder(workdir, join(scratch, "home"), { WORKSTATION_USER: "u_goal", WORKSTATION_MODEL: "test/scripted", GOAL_CALLS: callsFile, GOAL_GATES: gates });
    for (const worker of [MINE, DIRECT]) writeWorker(join(workdir, ".flow-state", "workforce", "org", "workers"), worker);
    const plugin = join(scratch, "plugin");
    cpSync(fixturePath(import.meta.url, "plugin"), plugin, { recursive: true });
    writeWorker(join(plugin, "workforce", "org", "workers"), PLUGINS);
    const driver = (...args: string[]) => {
      const out = JSON.parse(execFileSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [repoPath("goals", "workstation-lab", "a-folder-worker-joins-the-team", "fixture", "driver.mts"), ...args], { env, encoding: "utf8", cwd: scratch }).trim().split("\n").at(-1)!) as { ok: boolean; result?: unknown; error?: string };
      if (!out.ok) throw new Error(`setup: ${args[0]}: ${out.error}`);
      return out.result;
    };
    const { file } = driver("pack", plugin, join(scratch, "packed")) as { file: string };
    driver("add", file, workdir, "user");
    const lab = await serveWorkstationFolder({ workdir, env, port: await freePort(), pages, config: join(import.meta.dirname, "lab.config.mts"), log: join(scratch, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
    const browser = await launchChromium();
    defer(() => browser.close());
    /** A window of its own on `at`, with every teammate drawn. */
    const window = async (at = "/") => {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
      await page.goto(new URL(at, lab.origin).href);
      for (const { name } of [MINE, DIRECT, PLUGINS]) await teammateEntry(page, name).waitFor({ state: "attached", timeout: 60_000 });
      await composer(page).waitFor({ timeout: 60_000 });
      return page;
    };
    /** What the model was handed for the line that carried `word`. */
    const handed = (word: string): string => {
      const all = existsSync(callsFile) ? readFileSync(callsFile, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { word?: string; said: string }) : [];
      return all.find((call) => call.word === word)?.said ?? "";
    };
    return { page: await window(), window, handed, ask: (task: string) => writeFileSync(join(gates, task), "") };
  })
  .leg("a", "each session with a teammate is its own, and none is lost", async ({ page, window, handed, ask, until, check, equal, fail, evidence, over }) => {
    /** One signal's steps. A step the page never lets it take (a button that isn't there) is that signal's failure. */
    const signal = async (tag: string, steps: () => Promise<void>) => {
      try {
        await steps();
      } catch (error) {
        fail(tag, errorText(error).split("\n").slice(0, 3).join(" "));
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
      }
    };
    /** Which of `words` a text holds. */
    const holds = (text: string, words: Record<string, string>) => Object.keys(words).filter((key) => text.includes(words[key]!));
    const nameOf = (session: string) => entry(page, session).getAttribute("title");

    /** Two sessions with `who` and its main one, each a line, then a line each after a reload. */
    const apart = async (who: Worker) => {
      await openTeammate(page, who.name);
      const main = (await onScreen(page))!;
      const words: Record<string, string> = { main: await say(page, "In the main one.") };
      const boat = `the boat is ${fresh("n")}`;
      const first = await start(page, who.name);
      words.first = await say(page, `Remember that ${boat}.`);
      const second = await start(page, who.name);
      words.second = await say(page, "Plan the trip.");
      const drawn: Record<string, string[]> = {};
      await reload(page, who.name);
      const later: Record<string, string> = {};
      for (const [key, id] of [["first", first], ["second", second]] as const) {
        await openTeammate(page, who.name);
        await entry(page, id).click({ timeout: WAIT });
        await opened(page, id);
        await conversation(page).getByText(`Heard ${words[key]}.`).first().waitFor({ timeout: WAIT }).catch(() => undefined);
        drawn[key] = holds(await conversation(page).innerText(), words);
        later[key] = await say(page, "And then?");
      }
      const inputs = { first: holds(handed(later.first!), words), second: holds(handed(later.second!), words) };
      over(`${who.name}'s model inputs`, [handed(later.first!), handed(later.second!)].filter((said) => said !== ""));
      equal("apart", [new Set([main, first, second]).size, drawn, inputs], [3, { first: ["first"], second: ["second"] }, { first: ["first"], second: ["second"] }], `${who.name}: how many sessions, whose lines each draws, and whose the model is handed in each after a reload`);
      check("apart", handed(later.second!).includes(boat), `${who.name}: what it was told to remember in one session didn't reach the other`);
      evidence(`apart: ${who.name}'s two sessions and Main each hold their own words only; the memory made in one reached the other`);
      // The second one's name now: nothing more is written in it.
      await page.waitForTimeout(500);
      return { main, first, second, words, name: (await nameOf(second))! };
    };

    /** The composer's menu starts one, and moves between two; each line lands in the one it names. */
    const switched = async ({ first, words }: { first: string; words: Record<string, string> }) => {
      const pick = await menu(page);
      await pick.getByRole("menuitem", { name: "New session" }).click();
      await page.waitForFunction((had) => ![...had, null].includes(document.querySelector("textarea[data-composer]")?.getAttribute("data-session-id") ?? null), [first], { timeout: WAIT });
      await page.waitForTimeout(500);
      const third = (await onScreen(page))!;
      words.third = await say(page, "Book the berth.");
      const name = (await nameOf(first))!;
      await (await menu(page)).getByRole("menuitemradio", { name }).click();
      await opened(page, first);
      const back = await say(page, "Which boat?");
      const thirds = await nameOf(third);
      await (await menu(page)).getByRole("menuitemradio", { name: thirds! }).click();
      await opened(page, third);
      const again = await say(page, "Which berth?");
      equal("switched", [holds(handed(back), words), holds(handed(again), words)], [["first"], ["third"]], "whose words the model is handed for the line sent after each switch");
      evidence("switched: the menu started a session and moved between two; each line landed in the one it named");
      return third;
    };

    /** A session is named by what it is about, once a line says; one you type holds after two more lines and a reload. */
    const named = async (who: Worker) => {
      const session = await start(page, who.name);
      await say(page, "Hello");
      await page.waitForTimeout(500);
      const greeted = await nameOf(session);
      await say(page, "Compare our rivals' prices.");
      const first = await until(() => nameOf(session), (name) => name !== "Untitled", { ms: WAIT });
      const kept = `Prices ${fresh("n")}`;
      await (await menu(page)).getByRole("menuitem", { name: "Rename" }).click();
      const form = page.getByRole("form", { name: "Rename session" });
      await form.getByLabel("Session name").fill(kept);
      await form.getByRole("button", { name: "Save" }).click();
      await form.waitFor({ state: "detached", timeout: WAIT });
      await say(page, "Add the yearly ones.");
      await say(page, "Drop the smallest.");
      const now = await until(() => nameOf(session), (name) => name === kept, { ms: 5_000 });
      await reload(page, who.name);
      await entry(page, session).waitFor({ state: "attached", timeout: WAIT });
      equal("named", [greeted, first, now, await nameOf(session)], ["Untitled", "Competitor Pricing", kept, kept], `${who.name}: the session's name after a greeting, after a line that says what it is about, then renamed with two more lines, then after a reload`);
      evidence(`named: "${first}", then "${kept}" held through two more lines and a reload`);
      return kept;
    };

    /** Two of one teammate's sessions pinned: after a reload each pin opens its own. */
    const pinned = async (who: Worker, sessions: readonly string[]) => {
      const pins = page.locator('nav[aria-label="Rail"] [data-rail-pin]');
      const had = await pins.count();
      await openTeammate(page, who.name);
      const names: string[] = [];
      for (const id of sessions) {
        names.push((await nameOf(id))!);
        await entry(page, id).hover();
        await page.getByRole("button", { name: `Pin ${names.at(-1)} to the rail`, exact: true }).click({ timeout: WAIT });
      }
      await reload(page, who.name);
      const after = await until(() => pins.count(), (n) => n === had + sessions.length, { ms: WAIT });
      equal("pinned", after - had, sessions.length, `pins on the rail after a reload for ${sessions.length} of ${who.name}'s sessions`);
      const opens: (string | null)[] = [];
      for (const [i, id] of sessions.entries()) {
        await page.locator(`nav[aria-label="Rail"] [data-rail-pin="${names[i]}, ${who.name}"]`).click({ timeout: WAIT });
        opens.push(await until(() => onScreen(page), (now) => now === id, { ms: 5_000 }));
      }
      equal("pinned", opens, [...sessions], `the session each of ${who.name}'s pins opens`);
      await shot(page, "pins");
      evidence(`pinned: ${sessions.length} of ${who.name}'s sessions on the rail after a reload, each pin opening its own`);
    };

    /** With {@link MANY} open, the oldest opens from the list and from ⌘K; a closed one leaves the list, is found, and comes back. */
    const found = async (who: Worker, main: string) => {
      const list = listOf(page, who.name);
      await openTeammate(page, who.name);
      const open = async () => {
        const all = list.getByRole("button", { name: /^Show all/ });
        if (await all.isVisible()) await all.click();
        return list.locator("[data-session]").evaluateAll((each) => each.map((el) => el.getAttribute("data-session")!));
      };
      const had = (await open()).length;
      const made: { id: string; word: string }[] = [];
      for (let n = had; n < MANY; n += 1) made.push({ id: await start(page, who.name), word: await say(page, `Note ${n}.`) });
      await reload(page, who.name);
      await openTeammate(page, who.name);
      const short = await list.locator("[data-session]").count();
      const all = await open();
      await shot(page, `list-${who.id}`);
      equal("found", [all.length, all[0]], [MANY, main], `${who.name}: how many sessions Show all lists, and the first`);
      check("found", short < MANY, `${who.name}: the short list drew all ${short}`);
      // The view lists the latest first, so the last is the oldest.
      const oldest = all.at(-1)!;
      const oldestName = (await nameOf(oldest))!;
      await entry(page, oldest).click();
      await opened(page, oldest);
      await entry(page, main).click();
      await opened(page, main);
      await findByName(page, oldestName);
      await opened(page, oldest);

      const { id, word } = made[0]!;
      await entry(page, id).click();
      await opened(page, id);
      const name = (await nameOf(id))!;
      const drawn = async () => {
        await conversation(page).getByText(`Heard ${word}.`).first().waitFor({ timeout: WAIT }).catch(() => undefined);
        return (await conversation(page).innerText()).includes(word);
      };
      const isListed = () => listed(page, who.name, id);
      await (await menu(page)).getByRole("menuitem", { name: /^Close/ }).click();
      await opened(page, main);
      const away = await until(isListed, (n) => n === 0, { ms: WAIT });
      await reload(page, who.name);
      await openTeammate(page, who.name);
      await open();
      const stillAway = await isListed();
      await findByName(page, name);
      await opened(page, id);
      const lines = await drawn();
      await say(page, "One more.");
      const back = await until(isListed, (n) => n === 1, { ms: WAIT });
      equal("found", [away, stillAway, lines, back], [0, 0, true, 1], `${who.name}: whether the closed session is listed, listed after a reload, has its line when ⌘K opens it, and is listed after the next line`);
      evidence(`found: ${MANY} open with ${who.name}, the oldest opened from Show all and from ⌘K; a closed one left the list, opened from ⌘K with its lines, and came back with the next line`);
    };

    let mine: Awaited<ReturnType<typeof apart>> | undefined;
    await signal("apart", async () => void (mine = await apart(MINE)));
    await signal("switched", async () => void (await switched(mine!)));
    await signal("named", async () => void (await named(MINE)));
    await signal("pinned", () => pinned(MINE, [mine!.first, mine!.second]));
    await signal("found", () => found(MINE, mine!.main));
    let plugins: Awaited<ReturnType<typeof apart>> | undefined;
    await signal("apart", async () => void (plugins = await apart(PLUGINS)));
    await signal("named", async () => void (await named(PLUGINS)));
    await signal("found", () => found(PLUGINS, plugins!.main));

    // Otto's id, as an address names it.
    await openTeammate(page, DIRECT.name);
    await page.waitForFunction((had) => !location.search.includes(had), PLUGINS.id, { timeout: WAIT });
    const otto = new URL(page.url()).searchParams.get("worker")!;
    /** What is marked as waiting on you: teammates, and sessions. */
    const marked = async () => ({
      teammates: await page.locator(`${nav} [data-worker]:has([data-needs-you])`).evaluateAll((all) => all.map((el) => el.getAttribute("data-worker"))),
      sessions: await page.locator(`${nav} [data-session]`).evaluateAll((all) => all.filter((el) => /\byou\b/.test(el.lastElementChild === el.firstElementChild ? "" : (el.textContent ?? "").slice((el.firstElementChild?.textContent ?? "").length))).map((el) => el.getAttribute("data-session"))),
    });
    const popup = (task: string) => page.getByRole("dialog", { name: new RegExp(task) });
    /** File a task from a session of its own, away from it before the task asks. Closed first, when `closed`. */
    const waits = async (closed: boolean) => {
      const task = fresh("t");
      await openTeammate(page, MINE.name);
      const session = await start(page, MINE.name);
      await say(page, `File ${task} to ${otto}`);
      if (closed) await (await menu(page)).getByRole("menuitem", { name: /^Close/ }).click({ timeout: WAIT });
      else await entry(page, mine!.main).click();
      await opened(page, mine!.main);
      if (closed) await until(() => listed(page, MINE.name, session), (n) => n === 0, { ms: WAIT });
      ask(task);
      const now = await until(marked, (m) => m.teammates.length > 0 && m.sessions.length > 0, { ms: WAIT });
      equal("waits", now, { teammates: [MINE.name], sessions: [session] }, `what is marked when a task filed in a ${closed ? "closed" : "session that isn't open"} waits`);
      if (closed) await shot(page, "waits");
      await entry(page, session).click({ timeout: WAIT });
      await opened(page, session);
      await page.getByRole("complementary").getByText(task).first().click({ timeout: WAIT });
      await popup(task).waitFor({ timeout: WAIT });
      const link = page.url();
      const asked = popup(task).getByRole("region", { name: "Waiting on you" });
      await asked.getByLabel("Your answer").fill("1987");
      await asked.getByRole("button", { name: "Answer" }).click();
      const after = await until(marked, (m) => m.teammates.length + m.sessions.length === 0, { ms: WAIT });
      equal("waits", after, { teammates: [], sessions: [] }, "what is still marked once it is answered");
      await page.keyboard.press("Escape");
      await popup(task).waitFor({ state: "detached", timeout: WAIT });
      evidence(`waits: a task filed in a session ${closed ? "closed since" : "that isn't open"} marked it and ${MINE.name} only, opened from it, and answering cleared both`);
      return { session, task, link };
    };
    const links: { session: string; task: string; link: string; closed: boolean }[] = [];
    await signal("waits", async () => void links.push({ ...(await waits(false)), closed: false }));
    await signal("waits", async () => void links.push({ ...(await waits(true)), closed: true }));

    await signal("linked", async () => {
      check("linked", links.length === 2, `${links.length} of 2 tasks gave an address`);
      for (const { session, task, link, closed } of links) {
        // Answered, the closed one is among the closed again.
        if (closed) equal("linked", await until(() => listed(page, MINE.name, session), (n) => n === 0, { ms: WAIT }), 0, "whether the closed session is still listed once its task is answered");
        const other = await window(link);
        await other.getByRole("dialog", { name: new RegExp(task) }).waitFor({ timeout: WAIT });
        await other.waitForTimeout(1_000);
        if (equal("linked", await onScreen(other), session, `the session the address of a task filed in ${closed ? "a closed" : "an open"} one opens`)) evidence(`linked: a new window on the task's address opened the ${closed ? "closed" : "open"} session that filed it`);
        await other.context().close();
      }
    });

    await signal("direct", async () => {
      const offered = async (name: string) => ({
        list: await listOf(page, name).count(),
        menu: await page.locator("[data-session-menu]").count(),
        plus: await page.locator(nav).getByRole("button", { name: `New session with ${name}`, includeHidden: true }).count(),
      });
      await openTeammate(page, DIRECT.name);
      await page.getByLabel(`Message ${DIRECT.name}`).waitFor({ timeout: WAIT });
      await page.waitForTimeout(1_000);
      equal("direct", await offered(DIRECT.name), { list: 0, menu: 0, plus: 0 }, `the session list, menu and New session of ${DIRECT.name}, a direct report`);
      await openTeammate(page, MINE.name);
      await entry(page, mine!.main).click();
      await opened(page, mine!.main);
      await teammateEntry(page, MINE.name).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const form = page.getByRole("form", { name: `Edit ${MINE.name}` });
      await form.getByLabel(`List for ${MINE.name}`).selectOption({ label: "Direct Reports" });
      await form.getByRole("button", { name: "Save" }).click();
      await form.waitFor({ state: "detached", timeout: WAIT });
      const moved = await until(() => offered(MINE.name), (now) => now.list === 0 && now.plus === 0, { ms: WAIT });
      equal("direct", moved, { list: 0, menu: 1, plus: 0 }, `the same of ${MINE.name}, moved to Direct Reports with sessions it had`);
      const pick = await menu(page);
      const starts = await pick.getByRole("menuitem", { name: "New session" }).count();
      await shot(page, "menu");
      const all = pick.getByRole("menuitem", { name: /^Show all/ });
      if ((await all.count()) > 0) await all.click();
      await pick.getByRole("menuitemradio", { name: mine!.name }).click();
      await opened(page, mine!.second);
      await conversation(page).getByText(`Heard ${mine!.words.second}.`).first().waitFor({ timeout: WAIT });
      equal("direct", starts, 0, "New session in a direct report's menu");
      evidence(`direct: ${DIRECT.name} offers no sessions; ${MINE.name}, moved to Direct Reports, still opens one it had, and starts none`);
    });
  })
  .run();
