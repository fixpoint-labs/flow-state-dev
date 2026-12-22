import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { REPO_ROOT, stopProcessGroup } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { itemsOf, serveTeammatesFolder, sleep, teammatesFolder } from "../lab.mts";
const HERE = fileURLToPath(new URL(".", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "threads-poc-")), workdir = join(dir, "workdir"), log = join(dir, "model.jsonl");
const OUT = process.env.POC_OUT!; mkdirSync(OUT, { recursive: true });
mkdirSync(workdir); writeFileSync(log, "");
execFileSync("git", ["init", "-q", workdir]); writeFileSync(join(workdir, "README.md"), "# x\n");
execFileSync("git", ["-C", workdir, "add", "."]); execFileSync("git", ["-C", workdir, "-c", "user.name=g", "-c", "user.email=g@example.com", "commit", "-qm", "r"]);
const env = teammatesFolder(workdir, join(dir, "home"), { TEAMMATES_USER: "u_goal", POC_LOG: log });
cpSync(join(HERE, "plugin"), join(dir, "plugin"), { recursive: true });
const driver = (...a: string[]) => { const r = JSON.parse(execFileSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [join(HERE, "../a-folder-worker-joins-the-team/fixture/driver.mts"), ...a], { env, encoding: "utf8", cwd: HERE }).trim().split("\n").at(-1)!); if (!r.ok) throw new Error(r.error); return r.result; };
const packed = driver("pack", join(dir, "plugin"), join(dir, "packed")); driver("add", packed.file, workdir, "user");
const port = Number(process.env.POC_PORT ?? 47_123), serveIt = () => serveTeammatesFolder({ workdir, env, port, config: join(HERE, "config.mts"), log: join(dir, "server.log") });
let lab = await serveIt(); if (lab.exited !== undefined) throw new Error(lab.log().slice(-3000));
const res: Record<string, unknown> = {}; const ok = (k: string, v: boolean, d: unknown = "") => { res[k] = v; console.log(v ? "PASS" : "FAIL", k, typeof d === "string" ? d : JSON.stringify(d)); };
const step = async (k: string, f: () => Promise<void>) => { try { await f(); } catch (e) { ok(k + " (threw)", false, String(e).slice(0, 600)); await page.screenshot({ path: join(OUT, `fail-${k}.png`) }).catch(() => {}); } };
const browser = await launchChromium(() => stopProcessGroup(lab.child));
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage(); page.setDefaultTimeout(15_000);
const errors: string[] = []; page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300))); page.on("pageerror", (e) => errors.push("pageerror " + e.message));
const fsd = createClient({ userId: "u_goal", baseUrl: lab.origin }), wf = createWorkforceClient(fsd);
const main = page.locator('main[aria-label="Conversation"]'), thread = page.locator('[data-poc="thread"]'), box = page.getByLabel("Message in thread");
let sid = "", mainId = "", worker = "";
const text = async (id: string) => JSON.stringify(await itemsOf(fsd, id));
try {
  await page.goto(lab.origin);
  const tab = page.getByRole("tab", { name: "Threads" }).or(page.getByRole("button", { name: "Threads", exact: true })).first();
  await step("open", async () => {
    await main.waitFor(); await tab.click();
    worker = new URL(page.url()).searchParams.get("worker") ?? ""; console.log("url", page.url());
    await main.getByRole("textbox").fill("MAINWORD keep this in the main one"); await page.keyboard.press("Enter");
    await main.getByText("Heard: MAINWORD").waitFor(); await main.getByText(/END$/).waitFor();
    await page.locator('[data-poc="start"]').click(); await box.waitFor(); sid = (await thread.getAttribute("data-session"))!;
    ok("sheet draws a composer", true, sid);
  });
  await step("talk", async () => {
    await box.fill("THREADWORD only in the thread"); await box.press("Enter");
    await thread.getByText("Heard: THREADWORD").waitFor(); const early = (await thread.innerText()).includes("END"); await page.screenshot({ path: join(OUT, "1-streaming.png") });
    await thread.getByText(/END$/).waitFor(); ok("reply streams into the sheet", !early); ok("reply drawn as Markdown", (await thread.locator("li").count()) === 2 && (await thread.locator('[data-streamdown="strong"]').count()) > 0);
    ok("Teammates' own line look, with Copy", (await thread.locator('[data-entry="assistant"]').count()) === 1 && (await thread.locator('[data-entry="user"]').count()) === 1, { copy: await thread.locator('[data-part="copy-reply"]').count() });
    ok("main conversation on screen has no thread text", !(await main.innerText()).includes("THREADWORD"));
    await page.screenshot({ path: join(OUT, "2-thread.png") });
  });
  await step("keys2", async () => {
    mainId = (await wf.ensureWorkerSession({ worker: "teammates.chief-of-staff" })).id;
    const row = page.locator('button[data-worker="Chief of Staff"]');
    const last = async (id: string) => (await fsd.sessions.requests(id, { limit: 20 })).sort((a, b) => (a.startedAtMs ?? 0) - (b.startedAtMs ?? 0)).map((r) => `${r.actionName}:${r.status}`);
    await box.press("Escape"); await thread.waitFor({ state: "detached" });
    const mainBox = main.getByRole("textbox"); const open = () => page.getByRole("button", { name: "Thread 1" }).click();
    await mainBox.fill("SLOW MAINWORD a"); await mainBox.press("Enter"); await main.getByText("Heard: SLOW").waitFor();
    await open(); await box.waitFor(); await box.fill("SLOW THREADWORD"); await box.press("Enter"); await page.locator('[data-poc="stop"]').waitFor();
    console.log("both running", await last(mainId), await last(sid));
    await page.locator('[data-poc="stop"]').click(); await page.waitForTimeout(1500);
    console.log("after the thread's Stop", await last(mainId), await last(sid));
    await box.focus(); await page.keyboard.press("Control+."); await page.waitForTimeout(1500);
    console.log("after Ctrl+. in the thread composer: main", await last(mainId), "thread", await last(sid));
  });
  await step("keys3", async () => {
    await wf.send(mainId, "SLOW MAINWORD c"); await page.waitForTimeout(1500);
    if ((await box.count()) === 0) { await page.getByRole("button", { name: "Thread 1" }).click(); await box.waitFor(); }
    await box.fill("SLOW THREADWORD c"); await box.press("Enter"); await page.locator('[data-poc="stop"]').waitFor(); await page.waitForTimeout(500);
    const rows = async (id: string) => (await fsd.sessions.requests(id, { limit: 20 })).map((r) => `${r.actionName}:${r.status}`).join(" ");
    console.log("K3 before", await rows(mainId), "|", await rows(sid));
    await box.focus(); await page.keyboard.press("Control+."); await page.waitForTimeout(1500);
    console.log("K3 Ctrl+. with the thread running: main", await rows(mainId), "| thread", await rows(sid));
  });
  const rows = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  ok("the thread's turns carried the plugin's brief", rows.filter((r) => r.last.includes("THREADWORD")).every((r) => r.brief) && rows.some((r) => r.last.includes("THREADWORD")));
  ok("the main conversation's turns didn't", rows.filter((r) => r.last.includes("MAINWORD")).every((r) => !r.brief));
  console.log("console errors:", JSON.stringify([...new Set(errors)], null, 1));
} finally { await browser.close(); stopProcessGroup(lab.child); console.log("scratch", dir); }
