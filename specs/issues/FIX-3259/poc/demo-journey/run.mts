/**
 * POC (throwaway, FIX-3259): the acceptance journey, in a browser, on the real Teammates server
 * with no provider key and no coding-agent login.
 *
 *     pnpm tsx specs/issues/FIX-3259/poc/demo-journey/run.mts
 *     DEMO_CONTROL=no-script pnpm tsx specs/issues/FIX-3259/poc/demo-journey/run.mts   # must FAIL
 *
 * Needs the pages built: `pnpm --filter @flow-state-dev/teammates exec vite build`.
 *
 * Steps: launch (time it), ask Chief of Staff to gather facts, see Researcher's answer come back
 * (in both conversations), ask for a short draft (one task for Writer), reload, and see it all
 * again. The launch date is drawn per run and written only into the folder's README, so the
 * script can't state it unless the real tool read it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { stopProcessGroup } from "../../../../../goals/lib/index.mts";
import { launchChromium } from "../../../../../goals/lib/playwright.mts";
import { sleep, startTeammates } from "../../../../../goals/teammates-lab/lab.mts";
import { ASKS } from "./script.mts";

const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October"];
const date = `${1 + Math.floor(Math.random() * 27)} ${months[Math.floor(Math.random() * months.length)]}`;

const scratch = mkdtempSync(join(tmpdir(), "teammates-demo-"));
const workdir = join(scratch, "workdir");
mkdirSync(workdir, { recursive: true });
writeFileSync(join(workdir, "README.md"), `# Relay\n\nProduct: Relay\nLaunch date: ${date}\nBeta teams: 40\nPrice: $12 per seat a month\n`);
writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", ...args], { cwd: workdir });
git("init", "-q", "-b", "main");
git("add", ".");
git("commit", "-q", "-m", "Start the README");

// No provider key and no coding-agent login reach the server.
const noKeys = Object.fromEntries(
  ["AI_GATEWAY_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "CODEX_API_KEY", "CURSOR_API_KEY", "GITHUB_TOKEN"].map((k) => [k, ""]),
);
const config = fileURLToPath(new URL("./demo.config.mts", import.meta.url));

const results: { step: string; ok: boolean; note: string }[] = [];
const record = (step: string, ok: boolean, note: string) => {
  results.push({ step, ok, note });
  console.error(`${ok ? "PASS" : "FAIL"} [${step}] ${note}`);
};

const launchedAt = Date.now();
const lab = await startTeammates(scratch, "you", { ...noKeys, ...(process.env.DEMO_CONTROL ? { DEMO_CONTROL: process.env.DEMO_CONTROL } : {}) }, workdir, undefined, undefined, config);
record("launch", true, `answered after ${((Date.now() - launchedAt) / 1000).toFixed(1)}s`);
const browser = await launchChromium(() => stopProcessGroup(lab.child));

const conversation = (page: Page) => page.getByRole("main", { name: "Conversation" });
const shown = async (page: Page) => (await conversation(page).innerText().catch(() => "")) as string;
async function until(page: Page, test: (text: string) => boolean, ms: number): Promise<{ ok: boolean; text: string }> {
  let text = "";
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    text = await shown(page);
    if (test(text)) return { ok: true, text };
  }
  return { ok: false, text };
}
async function open(page: Page, name: string) {
  await page.locator(`nav[aria-label="Workers"] [data-worker="${name}"]`).click();
  await conversation(page).getByRole("heading", { name }).waitFor({ timeout: 15_000 });
}
async function say(page: Page, worker: string, text: string) {
  const box = page.getByLabel(`Message ${worker}`);
  await box.fill(text);
  await box.press("Enter");
}

try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(lab.origin);
  await open(page, "Chief of Staff");

  await say(page, "Chief of Staff", ASKS.facts);
  const facts = await until(page, (t) => t.includes(`Launch date: ${date}`) && t.includes("Researcher came back"), 60_000);
  record("gather facts", facts.ok, facts.ok ? `Chief of Staff relayed Researcher's answer with ${date}, ${((Date.now() - launchedAt) / 1000).toFixed(1)}s after launch` : `no relayed answer with ${date}; page tail:\n${facts.text.slice(-800)}`);

  await open(page, "Researcher");
  const theirs = await until(page, (t) => t.includes(`Launch date: ${date}`), 15_000);
  record("teammate responds", theirs.ok, theirs.ok ? "Researcher's own conversation holds the message and its answer" : `Researcher's conversation:\n${theirs.text.slice(-800)}`);

  await open(page, "Chief of Staff");
  await say(page, "Chief of Staff", ASKS.draft);
  const draft = await until(page, (t) => t.includes(`launches on ${date}`) && t.includes("draft is in"), 90_000);
  record("short draft", draft.ok, draft.ok ? "Writer's task finished and its draft (with the README's date) reached Chief of Staff" : `no draft with ${date}; page tail:\n${draft.text.slice(-1200)}`);

  await page.reload();
  await open(page, "Chief of Staff");
  const again = await until(page, (t) => t.includes(ASKS.facts) && t.includes(`Launch date: ${date}`) && t.includes(`launches on ${date}`), 30_000);
  record("reload", again.ok, again.ok ? "after a reload the conversation shows both asks, the facts and the draft" : `after reload:\n${again.text.slice(-1200)}`);
  await page.screenshot({ path: join(scratch, "after-reload.png"), fullPage: true });
  console.error(`screenshot: ${join(scratch, "after-reload.png")}; server log: ${join(scratch, "server.log")}`);
} finally {
  await browser.close().catch(() => undefined);
  stopProcessGroup(lab.child);
}

const failed = results.filter((r) => !r.ok);
console.error(failed.length === 0 ? `PASS: the journey ran end to end with no key (date ${date})` : `FAIL: ${failed.map((r) => r.step).join(", ")}`);
process.exit(failed.length === 0 ? 0 : 1);
