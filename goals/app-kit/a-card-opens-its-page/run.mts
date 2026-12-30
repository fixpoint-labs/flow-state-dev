/**
 * Goal: a card a plugin's tool puts in a conversation opens the plugin's page on that card's record.
 * See goal.md.
 *
 * Model-free (scripted), real host, real browser. Workstation's pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Workstation's own served by `fsdev dev` over those pages, with the plugin
 * `fixtures/lab.config.mts` installs.
 *
 * Signals:
 *   a:open  the second of two cards opens the page on its own quote
 *   a:back  Back is the conversation again, with both cards
 *
 * Controls:
 *   GOAL_CONTROL=item-only  a card is handed its item and nothing else: must FAIL a:open
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-card-opens-its-page/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of the cards.
 */
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

const ITEM_ONLY: PagePatch[] = [{ file: "src/components/fill-links.tsx", from: "<RendererPropsProvider value={value as unknown as Readonly<Record<string, unknown>>}>", to: "<RendererPropsProvider value={{}}>", why: "a card is handed its item and nothing else" }];

await goal("app-kit › a card opens its page", { model: "n/a", issue: "FIX-3413" })
  .control("item-only", { mustFail: ["a:open"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildWorkstationPages(scratch, control === "item-only" ? ITEM_ONLY : [], say);
    const folder = join(scratch, "folder");
    const env = workstationFolder(folder, join(scratch, "home"), { WORKSTATION_USER: "u_goal" });
    const port = await freePort();
    const served = await host({
      name: "Workstation",
      command: repoPath("node_modules", ".bin", "tsx"),
      args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fixturePath(import.meta.url, "lab.config.mts"), "--port", String(port), "--no-open"],
      cwd: folder,
      env,
      port,
      ready: "/",
    });
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(served.origin);
    return { page };
  })
  .leg("a", "a card leads to the record it shows, and Back to the conversation", async ({ page, equal, evidence }) => {
    const cards = page.locator("[data-quote-card]");
    await page.locator('nav[aria-label="Workers"] button[data-worker="Quoter"]').click({ timeout: 60_000 });
    for (const id of ["Q17", "Q42"]) {
      await page.locator("textarea").first().fill(`Show me [quote ${id}]`);
      await page.keyboard.press("Enter");
      await page.locator(`[data-quote-card="${id}"]`).waitFor({ timeout: 30_000 });
      await page.locator('[data-entry="assistant"]').nth(id === "Q17" ? 0 : 1).waitFor({ timeout: 30_000 });
    }
    if (process.env.GOAL_SHOTS !== undefined) await page.screenshot({ path: join(process.env.GOAL_SHOTS, "cards.png") });
    await page.getByRole("button", { name: "Open quote Q42" }).click();
    const quote = await page.locator("[data-quote]").getAttribute("data-quote", { timeout: 5_000 }).catch(() => null);
    if (equal("open", quote, "Q42", "the quote the page opened on")) evidence("open: the page, on Q42");
    if (quote === null) return;
    await page.goBack();
    await cards.first().waitFor({ timeout: 10_000 }).catch(() => undefined);
    if (equal("back", [await cards.count(), await page.locator("[data-quote]").count()], [2, 0], "cards and pages after Back")) evidence("back: the conversation, with both cards");
  })
  .run();
