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
const made = (items: any[]) => items.filter((x) => x.type === "tool_output" || x.type === "function_call_output" || JSON.stringify(x).includes('"taskId"')).map((x) => JSON.stringify(x)).filter((x) => x.includes("createTask"));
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
  await step("approval", async () => {
    await box.fill("HIREWORD please"); await box.press("Enter"); await page.waitForTimeout(6000);
    await page.screenshot({ path: join(OUT, `approval-${process.env.TAG}.png`) });
    const btn = thread.getByRole("button", { name: /approve|allow|hire/i });
    ok("the thread offers a way to approve", (await btn.count()) > 0, await thread.innerText().then((t) => t.slice(-300)));
    console.log("requests", (await fsd.sessions.requests(sid, { limit: 5 })).map((r) => `${r.actionName}:${r.status}`));
    const nav = await page.locator('button[data-worker="Chief of Staff"]').innerText().catch(() => "?"); console.log("sidebar row:", JSON.stringify(nav));
    if (await btn.count()) { await btn.first().click(); await page.waitForTimeout(4000); console.log("after approving", (await fsd.sessions.requests(sid, { limit: 5 })).map((r) => `${r.actionName}:${r.status}`), (await thread.innerText()).slice(-200)); }
  });
  await step("question", async () => {
    await box.fill("ASKWORD please"); await box.press("Enter"); await thread.getByText("Which week?").last().waitFor();
    await page.screenshot({ path: join(OUT, "question.png") });
    const field = thread.locator('[data-poc="lines"] input, [data-poc="lines"] textarea').last(); await field.fill("The first one");
    await thread.locator('[data-poc="lines"] button').filter({ hasText: /submit|send|answer/i }).last().click(); await page.waitForTimeout(3500);
    const last = (await fsd.sessions.requests(sid, { limit: 9 })).map((r) => r.status);
    ok("a question is answered in the thread", last.every((s) => s === "completed"), last);
  });
  await step("pass on", async () => {
    mainId = (await wf.ensureWorkerSession({ worker: "teammates.chief-of-staff" })).id;
        await box.fill("PASSWORD_ON please"); await box.press("Enter"); await page.waitForTimeout(9000);
    const [inThread, inMain] = [await text(sid), await text(mainId)];
    ok("the thread told its main conversation", inThread.includes("PASSEDTASK") && inMain.includes("PASSEDTASK"));
    const filed = made((await itemsOf(fsd, mainId)) as any[]); console.log("main filed:", filed.map((x) => x.slice(0, 500)));
    ok("the main conversation filed the task", filed.some((x) => /\\?"ok\\?":true/.test(x)));
    ok("the thread filed none", made((await itemsOf(fsd, sid)) as any[]).length === 0);
    await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, "passed.png") });
  });
  await step("control", async () => {
    const mainRow = (await fsd.sessions.get(mainId)) as any, count = async () => made((await itemsOf(fsd, mainId)) as any[]).length, before = await count();
    const other = await fsd.flow(mainRow.flowId ?? mainRow.flowKind).createSession({ state: { workerId: "teammates.chief-of-staff" } } as never);
    await wf.send(other.id, `NOT_A_THREAD to:${mainId}`); await page.waitForTimeout(9000);
    ok("another conversation's tell, in the same words, reached main", (await text(mainId)).includes("CONTROLTELL"));
    ok("and main filed nothing for it", (await count()) === before, { before });
  });
  await step("task", async () => {
    await box.fill("FILEWORD please"); await box.press("Enter"); await page.waitForTimeout(5000);
    console.log("TASK in thread:", (await thread.innerText()).slice(-260).replaceAll("\n", " | "));
    await box.press("Escape"); await thread.waitFor({ state: "detached" });
    await page.getByRole("tab", { name: /^Tasks/ }).first().click().catch(() => {}); await page.waitForTimeout(2500);
    await page.screenshot({ path: join(OUT, "task.png") });
    console.log("task filed in the thread:", JSON.stringify((await itemsOf(fsd, sid) as any[]).filter((x) => JSON.stringify(x).includes("POCTASK"))).slice(0, 900));
    console.log("TASK on the teammate's own screen:", (await page.locator("body").innerText()).includes("POCTASK"));
  });
  const rows = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  ok("the thread's turns carried the plugin's brief", rows.filter((r) => r.last.includes("THREADWORD")).every((r) => r.brief) && rows.some((r) => r.last.includes("THREADWORD")));
  ok("the main conversation's turns didn't", rows.filter((r) => r.last.includes("MAINWORD")).every((r) => !r.brief));
  console.log("console errors:", JSON.stringify([...new Set(errors)], null, 1));
} finally { await browser.close(); stopProcessGroup(lab.child); console.log("scratch", dir); }
