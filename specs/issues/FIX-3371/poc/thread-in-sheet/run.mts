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
  await step("isolation", async () => {
    const list = (await fsd.sessions.list({ userId: "u_goal" })) as any[]; const row = list.find((s) => s.id === sid);
    worker = worker || String((await fsd.sessions.state(sid) as any).state?.workerId); mainId = (await wf.ensureWorkerSession({ worker })).id;
    ok("main session is still the default one", mainId !== sid, { worker, mainId, sid, listed: !!row });
    ok("stored apart", !(await text(mainId)).includes("THREADWORD") && !(await text(sid)).includes("MAINWORD"));
    const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)); const t = calls.find((c) => c.last.includes("THREADWORD"));
    ok("the model in the thread doesn't see the main messages", t?.sawMain === false, { tools: t?.tools });
  });
  await step("parallel", async () => {
    await box.fill("SLOW THREADWORD"); await box.press("Enter"); await thread.getByText("Heard: SLOW").or(thread.getByText("Heard: THREADWORD")).last().waitFor();
    await page.locator('[data-poc="stop"]').waitFor();
    await wf.send(mainId, "MAINWORD second"); await main.getByText("Heard: MAINWORD second").waitFor();
    ok("both conversations answer at once", (await page.locator('[data-poc="stop"]').count()) === 1);
    await page.locator('[data-poc="stop"]').click(); await thread.locator('[data-line="stopped"]').waitFor();
    ok("Stop stops the thread's turn", true); await main.getByText(/END$/).nth(1).waitFor(); ok("and the main turn runs on", true);
  });
  await step("keys", async () => {
    await box.fill("a draft"); await box.press("Escape"); await page.waitForTimeout(400); ok("Esc in the composer closes the sheet", (await thread.count()) === 0);
    await page.getByRole("button", { name: "Thread 1" }).click(); await box.waitFor(); ok("reopened with history and the draft", (await box.inputValue()) === "a draft" && (await thread.getByText("Heard: THREADWORD").count()) > 0);
    await box.fill("SLOW THREADWORD esc"); await box.press("Enter"); await page.locator('[data-poc="stop"]').waitFor(); await page.keyboard.press("Control+."); await page.waitForTimeout(1500);
    ok("Ctrl+. (Stop key) stops the thread's turn", (await page.locator('[data-poc="stop"]').count()) === 0);
    if (await page.locator('[data-poc="stop"]').count()) await page.locator('[data-poc="stop"]').click();
    const bounds = await box.boundingBox(), dlg = await page.locator('[role="dialog"]').boundingBox(); ok("composer stays inside the sheet's visible area", !!bounds && !!dlg && bounds.y + bounds.height <= dlg.y + dlg.height + 1, { bounds, dlg });
  });
  await step("reload", async () => { await page.reload(); await main.waitFor(); await page.waitForTimeout(1500); ok("a reload closes the sheet, as D2 says", (await thread.count()) === 0); });
  await step("restart", async () => {
    stopProcessGroup(lab.child); await sleep(3000); lab = await serveIt(); if (lab.exited !== undefined) throw new Error(lab.log().slice(-1500));
    await page.goto(lab.origin); await main.waitFor(); await page.waitForTimeout(1000); if (!(await page.locator('[data-poc="start"]').isVisible())) await tab.click(); await page.getByRole("button", { name: "Thread 1" }).click(); await thread.getByText("Heard: THREADWORD").first().waitFor(); ok("thread is there after a server restart", true);
    await box.fill("AFTER restart THREADWORD"); await box.press("Enter"); await thread.getByText("Heard: AFTER").waitFor(); ok("and still answers", true); await page.waitForTimeout(3000); await page.screenshot({ path: join(OUT, "3-after-restart.png") });
  });
  await step("imports", async () => {
    // What the fills that import other packages say, loaded as the page loads them.
    const fills = (await fsd.view({ flowKind: "app-ui", name: "fills" } as never, { slot: "teammates.sheets" } as never).catch(async () => { const { viewRef } = await import("@flow-state-dev/client"); return fsd.view(viewRef("app-ui", "fills"), { slot: "teammates.sheets" } as never); })).value as any[];
    for (const f of fills) { const r = f.error ?? await page.evaluate((u) => import(u).then(() => "loads", (e) => String(e)), `${f.url}&userId=u_goal`); console.log("IMPORT", f.key, r); }
  });
  console.log("console errors:", JSON.stringify([...new Set(errors)], null, 1));
} finally { await browser.close(); stopProcessGroup(lab.child); console.log("scratch", dir); }
