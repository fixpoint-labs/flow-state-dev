/**
 * Goal: the user points a teammate at a plugin's item by naming it, and the teammate gets its text.
 * See goal.md.
 *
 * Model-free (scripted), real host, real browser. Workstation's pages are built once from a copy of
 * the package's source, knowing no plugin (a control's patch lands only in that copy, and is
 * printed). The plugins are packed and installed in the folder, as a user's are; what they hold is
 * made up per run. What a teammate was sent is read where its model is asked, and what the coding
 * agent was sent where the Codex program reads it, never on the page.
 *
 * Controls:
 *   GOAL_CONTROL=name-only         a picked item goes as its name alone: must FAIL teammate-has-it, from-the-item
 *   GOAL_CONTROL=skip-declaration  the start doesn't check what a plugin offers: must FAIL internal-stays-out
 *   GOAL_CONTROL=before            the page as it was before any of this: must FAIL the other four
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-item-goes-to-a-teammate/run.mts
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { createClient } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { openPluginsScreen, rowSwitch } from "../../lib/workstation-screens.mts";
import { buildWorkstationPages, openTeammate, sleep, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

/** `main` as it was before the page could take an item. */
const BEFORE = "0306b02a7d";
const NAME_ONLY: PagePatch[] = [
  { file: "src/lib/mentions.ts", from: "read: async () => (await ask(client, read, { id })) as { title: string; text: string },", to: "read: async () => ({ title, text: title }),", why: "a picked item goes as its name alone" },
];
const USER = "u_goal";
const TSX = repoPath("node_modules", ".bin", "tsx");

const made = () => randomBytes(4).toString("hex");
/** A title no other holds a word of, and a text of several lines. */
const item = (title: (word: string) => string) => {
  const word = made();
  return { id: made(), word, title: title(word), text: `First line ${made()}.\n\n- ${made()} (50%)\n- "${made()}" <b>\n\nLast line ${made()}.` };
};
type Item = ReturnType<typeof item>;

await goal("app-kit › a plugin's item goes to a teammate", { model: "n/a", issue: "FIX-3580" })
  .control("name-only", { mustFail: ["teammate-has-it", "from-the-item"] })
  .control("skip-declaration", {
    patches: [{ module: "packages/workstation/server/mentions.ts", from: "if \\(internal\\.length === 0\\) return flow;", to: "return flow;" }],
    mustFail: ["internal-stays-out"],
  })
  // The page offers nothing at all, so the plugin with its line added offers nothing either.
  .control("before", { mustFail: ["teammate-has-it", "opens-again", "from-the-item", "found-by-switcher"], alsoRed: ["internal-stays-out"] })
  .it("a teammate and a coding agent get the text of what is named, and a plugin can't offer what it keeps to itself", async ({ scratch, control, say, defer, host, check, equal, fail, evidence }) => {
    const pages = buildWorkstationPages(scratch, control === "name-only" ? NAME_ONLY : [], say, control === "before" ? BEFORE : undefined);
    const browser = await launchChromium();
    defer(() => browser.close());

    /** A Workstation folder with a coder of its own, its plugins to install, and the server over it. */
    const folder = (name: string) => {
      const root = join(scratch, name);
      const asked = join(scratch, `${name}-asked.jsonl`);
      const env = workstationFolder(root, join(scratch, `${name}-home`), { WORKSTATION_USER: USER, WORKSTATION_MODEL: "openai/gpt-6-luna", OPENAI_API_KEY: "scripted", GOAL_ASKED: asked, GOAL_CODER: "goal-coder" });
      // A coding run cuts its branch from a commit.
      execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: root });
      const coder = join(root, ".flow-state", "workforce", "org", "workers", "goal-coder");
      mkdirSync(coder, { recursive: true });
      writeFileSync(join(coder, "WORKER.md"), "---\ndescription: Runs coding tasks.\nflow: coder\nharness: goal-coder\n---\n\nYou run coding tasks.\n");
      return {
        install: (plugin: string) => execFileSync(TSX, [fixturePath(import.meta.url, "install.mts"), plugin, join(scratch, "packs"), root], { env, cwd: REPO_ROOT, stdio: "pipe" }),
        serve: async () => {
          const port = await freePort();
          return host({
            name: `Workstation over ${name}`,
            command: TSX,
            args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fixturePath(import.meta.url, "lab.config.mts"), "--port", String(port), "--no-open"],
            cwd: root,
            env,
            port,
            ready: "/",
          });
        },
        /** What was asked so far, in order. */
        asked: () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { to: "teammate" | "coder"; sent: unknown }) : []),
      };
    };
    const open = async (origin: string) => {
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      await page.goto(origin);
      return page;
    };
    /** Run a signal's steps: a step that doesn't come is that signal's failure, and the next ones still run. */
    const signal = async (tag: string, steps: () => Promise<void>) => {
      try {
        await steps();
      } catch (error) {
        fail(tag, (error as Error).message.split("\n").slice(0, 3).join(" "));
      }
    };

    // --- What the plugins offer, drawn per run ---
    const books = [item((w) => `Plan ${w}`), item((w) => `Pricing/${w} notes`), item((w) => `Plan ${w} again`)] as const;
    const papers = [item((w) => `Plan ${w} letter`), item((w) => `Brief ${w}`)] as const;
    const all: readonly Item[] = [...books, ...papers];
    const main = folder("folder");
    for (const name of ["shelf", "cabinet"]) main.install(fixturePath(import.meta.url, name));
    const served = await main.serve();
    const me = createClient({ userId: USER, baseUrl: served.origin });
    for (const { id, title, text } of books) await (await me.flow("shelf").send("put", { id, title, text }, { sessionId: oneOffSessionId() })).wait();
    for (const { id, title, text } of papers) await (await me.flow("cabinet").send("file", { paper: id, name: title, text }, { sessionId: oneOffSessionId() })).wait();
    const page = await open(served.origin);

    const box = () => page.locator("main form textarea");
    const offered = () => page.getByRole("listbox").getByRole("option");
    /** Type `@word`, and pick `picked` from the list. Answers how many were offered for `@`, and the titles for the whole word. */
    const mention = async (words: string, picked: Item) => {
      await box().fill("");
      await box().pressSequentially(`${words} @`);
      await offered().filter({ hasText: picked.title }).waitFor({ timeout: 10_000 });
      const before = await offered().count();
      await box().pressSequentially(picked.word.slice(0, 5));
      await page.waitForTimeout(600);
      const left = await offered().allTextContents();
      await offered().filter({ hasText: picked.title }).click({ timeout: 5_000 });
      return { before, left };
    };
    /** Send what is in the box, and answer what `to` was asked next. */
    const send = async (to: "teammate" | "coder"): Promise<unknown> => {
      const had = main.asked().length;
      await page.getByRole("button", { name: "Send", exact: true }).click({ timeout: 15_000 });
      for (const until = Date.now() + 90_000; Date.now() < until; await sleep(200)) {
        const now = main.asked().slice(had).find((one) => one.to === to);
        if (now !== undefined) return now.sent;
      }
      throw new Error(`the ${to} was asked nothing`);
    };
    /** Each string anywhere in `sent`. */
    const strings = (sent: unknown): string[] => (typeof sent === "string" ? [sent] : sent !== null && typeof sent === "object" ? Object.values(sent).flatMap(strings) : []);
    /** The title as a file's name has it: no slash. */
    const named = ({ title }: Item) => title.replaceAll("/", "-");
    /** Whether `sent` holds `picked`'s whole text, after its title in the same piece, and no text of an item that isn't in `had`. */
    const has = (tag: string, who: string, sent: unknown, picked: Item, had: readonly Item[] = []) => {
      const pieces = strings(sent);
      const under = pieces.some((piece) => piece.includes(picked.text) && piece.slice(0, piece.indexOf(picked.text)).includes(named(picked)));
      const others = all.filter((one) => one !== picked && !had.includes(one) && one.text.split("\n").some((line) => line.length > 3 && pieces.some((piece) => piece.includes(line)))).map(({ title }) => title);
      return check(tag, under && others.length === 0, `${who} was sent ${under ? "the text" : `no text under "${named(picked)}"`}${others.length === 0 ? "" : `, and the text of ${JSON.stringify(others)}`}: ${JSON.stringify(sent).slice(-600)}`);
    };
    const text = (on: Page) => on.locator("main pre[data-text]").textContent({ timeout: 10_000 });

    await signal("teammate-has-it", async () => {
      await openTeammate(page, "Chief of Staff");
      const book = await mention("What is in", books[1]);
      equal("teammate-has-it", [book.before > book.left.length, book.left], [true, [books[1].title]], "whether typing left fewer, and what it left");
      if (has("teammate-has-it", "the teammate", await send("teammate"), books[1])) evidence(`teammate-has-it: a book's whole text, ${book.before} offered and then 1`);
      await page.locator('[data-entry="assistant"]').first().waitFor({ timeout: 30_000 });
      await mention("[code] Do", papers[1]);
      if (has("teammate-has-it", "the coding agent", await send("coder"), papers[1])) evidence("teammate-has-it: a paper's whole text, in what Codex was sent");
    });

    await signal("opens-again", async () => {
      await page.reload();
      await page.getByRole("main").getByRole("button", { name: `Open ${books[1].title}`, exact: true }).click({ timeout: 15_000 });
      if (equal("opens-again", await text(page), books[1].text, "the text on the page the chip opens")) evidence("opens-again: the book's page, after a reload");
    });

    await signal("from-the-item", async () => {
      const use = async (key: string, picked: Item, where: Locator) => {
        await page.goto(`${served.origin}/?page=${key}&item=${picked.id}`);
        await page.getByRole("button", { name: "Use in a conversation" }).click({ timeout: 15_000 });
        await where.click({ timeout: 5_000 });
        await page.getByRole("button", { name: `Open ${picked.title}`, exact: true }).waitFor({ timeout: 15_000 });
        const had = main.asked().length;
        await page.waitForTimeout(1_000);
        check("from-the-item", main.asked().length === had, "a teammate was asked something before the user sent it");
        await box().fill("Shorten this");
        return new URL(page.url()).searchParams.get("session");
      };
      const inNew = await use("papers", papers[0], page.getByRole("menuitem", { name: /^Writer/ }).last());
      if (has("from-the-item", "the teammate in a new conversation", await send("teammate"), papers[0])) evidence("from-the-item: a paper's whole text, in a new conversation with Writer");
      await page.locator('[data-entry="assistant"]').first().waitFor({ timeout: 30_000 });
      // That conversation, now among the recent ones: the first of Writer's in the menu.
      const inRecent = await use("shelf", books[0], page.getByRole("group").filter({ hasText: "Recent conversations" }).getByRole("menuitem").filter({ hasText: "Writer" }).first());
      equal("from-the-item", inRecent, inNew, "the conversation opened from the recent ones");
      if (has("from-the-item", "the teammate in a recent conversation", await send("teammate"), books[0], [papers[0]])) evidence("from-the-item: a book's whole text, in the conversation from before");
    });

    await signal("found-by-switcher", async () => {
      await page.goto(served.origin);
      await openTeammate(page, "Chief of Staff");
      await box().waitFor({ timeout: 15_000 });
      await page.keyboard.press("ControlOrMeta+k");
      const switcher = page.getByRole("dialog", { name: "Switch to a teammate" });
      await switcher.getByRole("combobox").fill(books[2].word.slice(0, 5));
      await switcher.getByRole("option", { name: books[2].title, exact: true }).click({ timeout: 10_000 });
      const had = main.asked().length;
      const shown = await text(page);
      await openTeammate(page, "Chief of Staff");
      const attached = await page.locator("main form").getByRole("list", { name: "Attached files" }).count();
      if (equal("found-by-switcher", [shown, attached, main.asked().length], [books[2].text, 0, had], "the text on the page it opens, what is attached, and what was asked")) evidence("found-by-switcher: a book by its name, and its page");
    });
    await page.context().close();
    served.stop();

    await signal("internal-stays-out", async () => {
      const other = folder("other");
      const crate = join(scratch, "crate");
      cpSync(fixturePath(import.meta.url, "crate"), crate, { recursive: true });
      const standing = async () => {
        other.install(crate);
        const up = await other.serve();
        const on = await open(up.origin);
        await openPluginsScreen(on, up.origin);
        const row = on.locator('[data-plugin-row="crate"]');
        await row.waitFor({ timeout: 15_000 });
        const state = { on: (await rowSwitch(on, "crate").and(on.locator("[aria-checked=true]")).count()) === 1, says: (await row.innerText()).replace(/\s+/g, " ") };
        await on.goto(up.origin);
        await openTeammate(on, "Chief of Staff");
        await on.locator("main form textarea").pressSequentially("What is @");
        await on.waitForTimeout(1_500);
        const offers = await on.getByRole("listbox").getByRole("option").filter({ hasText: "Crate thing" }).count();
        await on.context().close();
        up.stop();
        await up.exited;
        return { ...state, offers };
      };
      const kept = await standing();
      check("internal-stays-out", !kept.on && /"log"[^.]*userVisible/.test(kept.says) && kept.offers === 0, `with its log not marked, the plugin is ${kept.on ? "on" : "off"}, offers ${kept.offers}, and its row says "${kept.says}"`);
      const source = join(crate, "kit", "index.ts");
      writeFileSync(source, readFileSync(source, "utf8").replace("} /* mark */", "}, userVisible: true"));
      const marked = await standing();
      check("internal-stays-out", marked.on && marked.offers === 1, `with its log marked, the plugin is ${marked.on ? "on" : "off"}, offers ${marked.offers}, and its row says "${marked.says}"`);
      evidence("internal-stays-out: off and named on its row, then on once the log is marked");
    });
  })
  .run();
