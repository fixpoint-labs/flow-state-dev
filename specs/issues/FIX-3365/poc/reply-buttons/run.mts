/** Drives the POC in headless Chromium. See README.md. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, repoPath, startHost } from "../../../../../goals/lib/index.mts";
import { launchChromium } from "../../../../../goals/lib/playwright.mts";
import { teammatesFolder } from "../../../../../goals/teammates-lab/lab.mts";

const dir = mkdtempSync(join(tmpdir(), "reply-buttons-"));
const pages = join(dir, "pages");
const teammates = repoPath("packages", "teammates");
const built = spawnSync(join(teammates, "node_modules/.bin/vite"), ["build", "--outDir", pages, "--emptyOutDir", "--logLevel", "error"], { cwd: teammates, encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } });
if (built.status !== 0) throw new Error(built.stderr || built.stdout);

const folder = join(dir, "folder");
const env = teammatesFolder(folder, join(dir, "home"), { TEAMMATES_USER: "u_poc" });
const port = await freePort();
const serve = (plugin: string) =>
  startHost({
    name: `Teammates, plugin ${plugin}`,
    command: repoPath("node_modules/.bin/tsx"),
    args: [repoPath("packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fileURLToPath(new URL("./lab.config.mts", import.meta.url)), "--port", String(port), "--no-open"],
    cwd: folder,
    env: { ...env, POC_PLUGIN: plugin },
    port,
    ready: "/",
  } as never);
const say = (name: string, value: unknown) => console.log(`${name}: ${JSON.stringify(value)}`);

const browser = await launchChromium();
let host = await serve("1");
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })).newPage();
  page.on("pageerror", (error) => say("page error", error.message));
  const open = async () => {
    await page.goto(host.origin);
    await page.locator('nav[aria-label="Workers"] button[data-worker]').first().click({ timeout: 60_000 });
  };
  const replies = page.locator('[data-entry="assistant"]');
  const words = () => replies.evaluateAll((all) => all.map((el) => [...el.querySelectorAll("button")].map((button) => button.textContent)));
  const send = async (text: string, n: number) => {
    await page.locator("textarea").first().fill(text);
    await page.keyboard.press("Enter");
    await page.waitForFunction((count) => document.querySelectorAll('[data-entry="assistant"]').length === count, n, { timeout: 30_000 });
    await page.waitForTimeout(900);
    if (n === 1) say("while it is being written", await words());
    await page.waitForFunction((count) => [...document.querySelectorAll('[data-entry="assistant"]')].filter((el) => el.querySelectorAll("button").length === 2).length === count, n, { timeout: 30_000 });
  };
  await open();
  for (const n of [1, 2, 3]) await send(`Where are we on the launch? (${n})`, n);
  say("three finished replies", await words());
  await replies.nth(1).hover();
  await page.screenshot({ path: join(dir, "start.png") });
  await replies.nth(1).getByRole("button", { name: "Start thread" }).click();
  const sheet = page.locator("[data-poc-thread]");
  await sheet.waitFor({ timeout: 10_000 });
  const id = await sheet.getAttribute("data-poc-thread");
  say("sheet", { id, text: await sheet.innerText() });
  await page.screenshot({ path: join(dir, "sheet.png") });
  await page.keyboard.press("Escape");
  say("after starting on the second", await words());
  await page.reload();
  await open();
  await page.getByRole("button", { name: "Open thread" }).waitFor({ timeout: 30_000 });
  say("after a reload", await words());
  await host.stop("SIGKILL");
  host = await serve("1");
  await open();
  await page.getByRole("button", { name: "Open thread" }).waitFor({ timeout: 30_000 });
  say("after a server restart", await words());
  await replies.nth(1).hover();
  await page.screenshot({ path: join(dir, "open.png") });
  await replies.nth(1).getByRole("button", { name: "Open thread" }).click();
  await sheet.waitFor({ timeout: 10_000 });
  say("same reply id", (await sheet.getAttribute("data-poc-thread")) === id);
  await host.stop("SIGKILL");
  host = await serve("0");
  await open();
  await replies.nth(2).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2_000);
  say("plugin removed", await words());
} finally {
  await browser.close();
  await host.stop("SIGKILL");
  console.log(`screenshots in ${dir}`);
}
