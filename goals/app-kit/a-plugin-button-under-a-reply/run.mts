/**
 * Goal: a plugin puts its own button under a teammate's reply, beside Copy, and each one acts on
 * that reply and says what is true of that reply. See goal.md.
 *
 * Model-free (scripted), real host, real browser. Workstation's pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Workstation's own (`packages/workstation/host.mts`) served by `fsdev dev` over those pages,
 * with the plugin kits `fixtures/lab.config.mts` installs. Headless Chromium reads what is drawn
 * under each reply, and in the sheet.
 *
 * Signals:
 *   a:waits           while the model pauses half way through a reply, that reply has no plugin button
 *   a:beside-copy     each finished reply has Copy, then the plugin's button, in one row, shown on hover
 *   a:quiet           a plugin whose button throws draws nothing, and the console has it once
 *   a:right-reply     Start on the second reply opens a sheet that quotes it, its teammate and its conversation
 *   a:label           then only that reply reads Open: not one of another teammate's with the same words,
 *                     nor a later one
 *   a:from-record     a note the plugin gets for the first reply with no click turns that one to Open
 *   a:opens-existing  Open shows the note there is, and makes no second one
 *   b:kept            the same after a server restart, in a new browser profile
 *   c:none            with the plugins removed, each reply has only Copy
 *   c:listed          `listPluginSlots` returns `workstation.replyButtons`
 *
 * Controls:
 *   GOAL_CONTROL=newest-reply  every button is told the newest reply: must FAIL a:right-reply
 *   GOAL_CONTROL=fixed-label   the button's words ignore the plugin's notes: must FAIL a:label
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-button-under-a-reply/run.mts
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, itemsOf, openTeammate, workstationFolder, type Item, type PagePatch } from "../../workstation-lab/lab.mts";

const USER = "u_goal";
/** The teammate whose reply is clicked, the one that gives one of the same words, and Plugin Manager, whose tool lists the slots. */
const CLICKED = { id: "teammates.chief-of-staff", name: "Chief of Staff" };
const OTHER = { id: "teammates.researcher", name: "Researcher" };
const MANAGER = { id: "teammates.plugin-manager", name: "Plugin Manager" };

/** `newest-reply`: every reply's buttons are told the conversation's newest one. */
const NEWEST_REPLY: PagePatch[] = [
  {
    file: "src/components/Conversation.tsx",
    from: "<ReplyButtonsProvider workerId={worker.id}",
    to: '<ReplyButtonsProvider newest={[...lines].reverse().find((line) => line.kind === "assistant")} workerId={worker.id}',
    why: "the conversation hands its buttons its newest reply",
  },
  { file: "src/components/ReplyButtons.tsx", from: "ReplyButtonsProvider({ workerId,", to: "ReplyButtonsProvider({ newest, workerId,", why: "the provider takes it" },
  { file: "src/components/ReplyButtons.tsx", from: "useMemo(() => ({ workerId, sessionId, ...links, fills }), [", to: "useMemo(() => ({ newest, workerId, sessionId, ...links, fills }), [newest, ", why: "and shares it with every reply" },
  { file: "src/components/ReplyButtons.tsx", from: "replyId={replyId} text={text}", to: "replyId={shared.newest.id} text={shared.newest.item.content[0].text}", why: "each button is told the newest reply, not its own" },
];

/** One reply as drawn: its words, and the words of each button under it, in order. */
type Drawn = { text: string; buttons: string[] };
const replies = (page: Page) => page.locator('[data-entry="assistant"]');
const drawn = (page: Page): Promise<Drawn[]> =>
  replies(page).evaluateAll((all) =>
    all.map((reply) => ({ text: [...reply.querySelectorAll("p")].map((p) => p.textContent).join(" "), buttons: [...reply.querySelectorAll("button")].map((button) => button.textContent ?? "") })),
  );
const labels = (all: Drawn[]) => all.map((reply) => reply.buttons.join(" | "));
/** Every reply has a plugin button, or none is owed one: the state a read waits for. */
const allHaveTwo = (n: number) => (all: Drawn[]) => all.length === n && all.every((reply) => reply.buttons.length === 2);

const send = async (page: Page, text: string) => {
  await page.locator("textarea").first().fill(text);
  await page.keyboard.press("Enter");
};

/** Press the button `name` under reply `at`, and read each note the sheet it opens shows; `undefined` when there is no such button or no sheet opens. */
async function notesFrom(page: Page, at: number, name: string): Promise<{ from: string; text: string }[] | undefined> {
  await replies(page).nth(at).hover();
  const pressed = await replies(page).nth(at).getByRole("button", { name }).click({ timeout: 5_000 }).then(() => true, () => false);
  if (!pressed) return undefined;
  const sheet = page.getByRole("dialog", { name: "Note" });
  if (!(await sheet.locator("[data-note]").first().waitFor({ timeout: 10_000 }).then(() => true, () => false))) return undefined;
  // A second note, were one made, is on the page's next read of the list.
  await page.waitForTimeout(1_000);
  const notes = await sheet.locator("[data-note]").evaluateAll((all) => all.map((note) => ({ from: note.querySelector("[data-note-from]")?.textContent ?? "", text: note.querySelector("blockquote")?.textContent ?? "" })));
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden", timeout: 5_000 });
  return notes;
}

const ONLY_COPY = "Copy";
const START = "Copy | Start note";
const OPEN = "Copy | Open note";

await goal("app-kit › a plugin button under a reply", { model: "n/a", issue: "FIX-3365" })
  // Told the newest reply, every button also finds (or misses) that one's note, so each later read of a label follows.
  .control("newest-reply", { mustFail: ["a:right-reply"], alsoRed: ["a:label", "a:from-record", "a:opens-existing", "b:kept"] })
  // With one label there is no Open to read or to press.
  .control("fixed-label", { mustFail: ["a:label"], alsoRed: ["a:from-record", "a:opens-existing", "b:kept"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildWorkstationPages(scratch, control === "newest-reply" ? NEWEST_REPLY : [], say);
    const folder = join(scratch, "folder");
    const gate = join(scratch, "gate");
    const env = workstationFolder(folder, join(scratch, "home"), { WORKSTATION_USER: USER, GOAL_GATE: gate, GOAL_FIXED_LABEL: control === "fixed-label" ? "1" : "" });
    const port = await freePort();
    /** Workstation on the run's one store, with `plugins` installed. */
    const serve = (plugins: string) =>
      host({
        name: `Workstation (plugins: ${plugins || "none"})`,
        command: repoPath("node_modules", ".bin", "tsx"),
        args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fixturePath(import.meta.url, "lab.config.mts"), "--port", String(port), "--no-open"],
        cwd: folder,
        env: { ...env, GOAL_PLUGINS: plugins },
        port,
        ready: "/",
      });
    const browser = await launchChromium();
    defer(() => browser.close());
    /** A page of a browser profile of its own, on Workstation. */
    const visit = async (origin: string) => {
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      const errors: string[] = [];
      page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));
      page.on("pageerror", (error) => void errors.push(`uncaught: ${error.message}`));
      await page.goto(origin);
      return { page, errors };
    };
    const client = createClient({ userId: USER, baseUrl: `http://127.0.0.1:${port}` });
    const sessionOf = async (worker: string) => (await createWorkforceClient(client).ensureWorkerSession({ worker })).id;
    const first = { host: await serve("reply-notes,broken") };
    return { serve, visit, client, sessionOf, gate, first };
  })
  .leg("a", "a button under each finished reply, acting on that one and saying what is true of it", async ({ first, visit, client, sessionOf, gate, until, check, equal, evidence, over }) => {
    const { page, errors } = await visit(first.host.origin);

    await openTeammate(page, OTHER.name);
    await send(page, "Where are we on the launch? (2)");
    await until(() => drawn(page), allHaveTwo(1), { ms: 30_000 });

    await openTeammate(page, CLICKED.name);
    await send(page, "Where are we on the launch? (1) [pause]");
    const half = await until(() => drawn(page), (all) => all.length === 1 && all[0]!.text.includes("holds"), { ms: 30_000 });
    // Long enough for a button that doesn't wait to join: the other teammate's reply already has its own.
    await page.waitForTimeout(1_000);
    const paused = await drawn(page);
    if (half[0]?.text.includes("holds") !== true || paused[0]?.text.includes("Pricing") !== false) throw new Error(`setup: the reply isn't paused half way: ${JSON.stringify(paused)}`);
    if (equal("waits", labels(paused), [ONLY_COPY], "the buttons under the half-written reply")) evidence(`waits: under ${JSON.stringify(paused[0]!.text)}, only Copy`);
    writeFileSync(gate, "");
    await until(() => drawn(page), allHaveTwo(1), { ms: 30_000 });
    for (const n of [2, 3]) {
      await send(page, `Where are we on the launch? (${n})`);
      await until(() => drawn(page), allHaveTwo(n), { ms: 30_000 });
    }

    const three = over("the replies", await drawn(page));
    const second = replies(page).nth(1);
    await second.hover();
    await page.waitForTimeout(400);
    const row = await second.locator("button").evaluateAll((all) => all.map((button) => ({ top: button.getBoundingClientRect().top, left: button.getBoundingClientRect().left, shown: button.checkVisibility({ opacityProperty: true }) })));
    const oneRow = row.length === 2 && row[0]!.top === row[1]!.top && row[0]!.left < row[1]!.left && row.every((button) => button.shown);
    if (equal("beside-copy", labels(three), [START, START, START], "the buttons under each finished reply") && check("beside-copy", oneRow, `pointed at, Copy and the button aren't shown in one row, Copy first: ${JSON.stringify(row)}`)) {
      evidence(`beside-copy: ${labels(three).join(" · ")}`);
    }
    // Over the reply at its right, so it covers neither the reply's words nor what comes after them.
    const place = await second.evaluate((reply) => {
      const [words, bar] = [reply.querySelector("p")!, reply.querySelector('[data-part="reply-buttons"]')!].map((el) => el.getBoundingClientRect());
      return { into: bar!.bottom - words!.top, short: words!.right - bar!.right, share: bar!.width / words!.width };
    });
    if (check("above", place.into <= 4 && Math.abs(place.short) <= 1 && place.share < 0.5, `the toolbar isn't above the reply's top right corner, as wide as its buttons: ${JSON.stringify(place)}`)) evidence(`above: ${JSON.stringify(place)}`);
    const about = errors.filter((line) => line.includes("broken plugin's button") || line.includes('"Broken"'));
    const alerts = await page.locator('[data-entry="assistant"] [role="alert"]').count();
    if (check("quiet", about.length === 1 && alerts === 0, `the broken button is on the console ${about.length} time(s), not once, with ${alerts} error(s) drawn: ${JSON.stringify(about)}`)) evidence(`quiet: ${JSON.stringify(about[0]!.split("\n")[0])}`);

    const session = await sessionOf(CLICKED.id);
    const started = await notesFrom(page, 1, "Start note");
    const wanted = [{ from: `${CLICKED.id} in ${session}`, text: three[1]!.text }];
    if (equal("right-reply", started, wanted, "the sheet Start opened from the second reply")) evidence(`right-reply: ${JSON.stringify(started)}`);

    await send(page, "Where are we on the launch? (4)");
    const after = await until(() => drawn(page), allHaveTwo(4), { ms: 30_000 });
    await openTeammate(page, OTHER.name);
    const others = await until(() => drawn(page), allHaveTwo(1), { ms: 30_000 });
    if (others[0]?.text !== after[1]?.text) throw new Error(`setup: ${OTHER.name}'s reply hasn't the clicked one's words: ${JSON.stringify([others, after])}`);
    const labelled = equal("label", labels(after), [START, OPEN, START, START], "the buttons once the second reply has a note and a later reply came");
    if (equal("label", labels(others), [START], `the buttons under ${OTHER.name}'s reply of the same words`) && labelled) evidence(`label: ${labels(after).join(" · ")}; ${OTHER.name}'s same words: ${labels(others)[0]}`);

    // A note for the first reply that no button made: the plugin's own action, as another page or a tool would call it.
    const said = (await itemsOf(client, session)).filter((item) => item.type === "message" && item.role === "assistant") as (Item & { id: string })[];
    const sent = client.flow("reply-notes").send("start", { replyId: said[0]!.id, workerId: CLICKED.id, sessionId: session, text: three[0]!.text }, { sessionId: `goal-${randomUUID()}` });
    const made = await (await sent).result();
    if (made.status !== "completed") throw new Error(`setup: the plugin kept no note for the first reply: ${JSON.stringify(made)}`);
    await page.reload();
    await openTeammate(page, CLICKED.name);
    const record = await until(() => drawn(page), allHaveTwo(4), { ms: 30_000 });
    if (equal("from-record", labels(record), [OPEN, OPEN, START, START], "the buttons once the plugin holds a note for the first reply")) evidence(`from-record: ${labels(record).join(" · ")}`);

    const opened = await notesFrom(page, 1, "Open note");
    if (equal("opens-existing", opened, wanted, "the sheet Open opened from the second reply")) evidence("opens-existing: the one note");
  })
  .leg("b", "after a server restart, in a new browser profile", async ({ first, serve, visit, sessionOf, until, equal, evidence }) => {
    await first.host.stop("SIGKILL");
    first.host = await serve("reply-notes,broken");
    const { page } = await visit(first.host.origin);
    await openTeammate(page, CLICKED.name);
    const all = await until(() => drawn(page), allHaveTwo(4), { ms: 30_000 });
    const kept = equal("kept", labels(all), [OPEN, OPEN, START, START], "the buttons after the restart");
    const opened = await notesFrom(page, 1, "Open note");
    if (equal("kept", opened, [{ from: `${CLICKED.id} in ${await sessionOf(CLICKED.id)}`, text: all[1]?.text }], "the sheet Open opened after the restart") && kept) evidence(`kept: ${labels(all).join(" · ")}, and Open shows the one note`);
  })
  .leg("c", "with the plugins removed, and in the list of slots", async ({ first, serve, visit, client, sessionOf, until, check, equal, evidence }) => {
    await first.host.stop("SIGKILL");
    first.host = await serve("");
    const { page } = await visit(first.host.origin);
    await openTeammate(page, CLICKED.name);
    await replies(page).nth(3).waitFor({ timeout: 30_000 });
    // As long as a plugin's button takes to join, and more.
    await page.waitForTimeout(2_000);
    const all = await drawn(page);
    if (equal("none", labels(all), [ONLY_COPY, ONLY_COPY, ONLY_COPY, ONLY_COPY], "the buttons with no plugin installed")) evidence("none: Copy only under all four");

    await openTeammate(page, MANAGER.name);
    await send(page, "Where can a plugin plug in? [slots]");
    const session = await sessionOf(MANAGER.id);
    const items = await until(() => itemsOf(client, session), (list) => list.some((item) => item.type === "tool_output" && item.blockName === "listPluginSlots" && (item as { status?: string }).status !== "in_progress"), { ms: 30_000, every: 500 });
    const listed = JSON.stringify(items.find((item) => item.type === "tool_output" && item.blockName === "listPluginSlots") ?? null);
    if (check("listed", listed.includes('workstation.replyButtons'), `listPluginSlots doesn't return workstation.replyButtons: ${listed.slice(0, 600)}`)) evidence("listed: listPluginSlots returns workstation.replyButtons");
  })
  .run();
