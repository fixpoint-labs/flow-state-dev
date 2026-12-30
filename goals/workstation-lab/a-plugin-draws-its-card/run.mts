/**
 * Goal check: a plugin's tool puts a card of the plugin's own design into a worker's conversation.
 * See goal.md for the contract.
 *
 * Workstation served over a fresh folder, on a real model. The fixture plugin (`stage-cards`: a
 * `stager` worker, a `showStage` tool that writes a `stage-cards:stage` data item, and the renderer
 * fill that draws it) is packed and added to the user scope through the real `add`. The person asks
 * Stager for a card whose title is drawn per run; headless Chromium reads the conversation.
 *
 *   pnpm tsx goals/workstation-lab/a-plugin-draws-its-card/run.mts
 *   GOAL_CONTROL=no-renderer …   the same plugin without its renderer fill: must FAIL on a:card
 *
 * Setup serves the lab with the plugin added and has Stager write the card's item; leg a reads
 * the page.
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { REPO_ROOT, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { itemsOf, serveWorkstationFolder, sleep, workstationFolder, type Fsd } from "../lab.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
/** The pack-and-add driver another plugin goal already proves. */
const DRIVER = join(HERE, "..", "a-folder-worker-joins-the-team", "fixture", "driver.mts");
const USER = "u_goal";
const WORKER = "stager";
const SETTLED = new Set(["completed", "failed", "incomplete", "aborted", "interrupted", "cancelled", "suspended"]);

/** A title only the item's value carries: no file names it. */
const TITLE = `Playtest ${randomInt(1000, 10_000)}`;

/** Every request in the user's conversations has ended or waits on them, for 10s running. */
async function quiet(fsd: Fsd): Promise<boolean> {
  for (let waited = 0, still = 0; waited < 4 * 60_000; waited += 2_000) {
    let done = true;
    for (const { id } of (await fsd.sessions.list({ userId: USER })) as Array<{ id: string }>) {
      if ((await fsd.sessions.requests(id, { limit: 50 })).some((request) => !SETTLED.has(String(request.status)))) done = false;
    }
    still = done ? still + 2_000 : 0;
    if (still >= 10_000) return true;
    await sleep(2_000);
  }
  return false;
}

/** Run the shared driver; its one JSON line. */
function driver(env: Record<string, string>, ...args: string[]): { ok: boolean; result?: unknown; error?: string } {
  const out = execFileSync(TSX, [DRIVER, ...args], { env, encoding: "utf8", cwd: join(HERE, "fixture") });
  return JSON.parse(out.trim().split("\n").at(-1)!) as { ok: boolean; result?: unknown; error?: string };
}

await goal("workstation-lab › a plugin draws its card", { model: "openai/gpt-6-luna", needs: ["AI_GATEWAY_API_KEY"] })
  // The same plugin, packed without its renderer fill.
  .control("no-renderer", { mustFail: ["a:card"] })
  .setup(async ({ scratch: dir, control, defer }) => {
    const workdir = join(dir, "workdir");
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
    writeFileSync(join(workdir, "README.md"), "# Lantern\n\nA small puzzle game about lighting a harbour.\n");
    execFileSync("git", ["-C", workdir, "add", "."]);
    execFileSync("git", ["-C", workdir, "-c", "user.name=goal", "-c", "user.email=goal@example.com", "commit", "-qm", "readme"]);
    const env = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: USER });

    // The plugin, without its renderer fill under the control, packed and added by the real `add`.
    const pluginDir = join(dir, "plugin");
    cpSync(join(HERE, "fixture", "plugin"), pluginDir, { recursive: true });
    if (control === "no-renderer") {
      const kit = join(pluginDir, "kit", "index.ts");
      const without = readFileSync(kit, "utf8").replace(/^.*\/\/ renderer-fill\n/m, "");
      if (without === readFileSync(kit, "utf8")) throw new Error("setup: the control found no renderer fill to drop");
      writeFileSync(kit, without);
    }
    const packed = driver(env, "pack", pluginDir, join(dir, "packed"));
    if (!packed.ok) throw new Error(`setup: pack: ${packed.error}`);
    const added = driver(env, "add", (packed.result as { file: string }).file, workdir, "user");
    if (!added.ok) throw new Error(`setup: add: ${added.error}`);

    const lab = await serveWorkstationFolder({ workdir, env, port: 46_000 + randomInt(0, 9_000), log: join(dir, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
    const browser = await launchChromium();
    defer(() => browser.close());
    const me = createClient({ userId: USER, baseUrl: lab.origin });
    const workers = createWorkforceClient(me);
    const ids = (await workers.roster()).map((entry) => entry.id);
    if (!ids.includes(WORKER)) throw new Error(`setup: the plugin's stager is not on the roster: ${ids.join(", ")}`);
    const session = await workers.ensureWorkerSession({ worker: WORKER });
    const flow = me.flow(session.flowId ?? session.flowKind);
    await flow.send("respond", { message: `Show the playtest stage card titled "${TITLE}".` }, { sessionId: session.id });
    if (!(await quiet(me))) throw new Error("setup: Stager still working after 4 minutes");
    // Setup, not the signal: the tool wrote the item. Without it the check reads nothing.
    const items = await itemsOf(me, session.id);
    const written = items.some((item) => item.type === "data" && (item as { dataType?: string }).dataType === "stage-cards:stage");
    if (!written) throw new Error(`setup: Stager wrote no stage card item; items: ${items.map((item) => item.type).join(", ")}`);
    return { dir, lab, browser };
  })
  .leg("a", "the plugin's fill draws the card in the conversation, Workstation's reply beside it", async ({ dir, lab, browser, check, evidence }) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
    await page.goto(lab.origin);
    // A sidebar row is named by the worker's name.
    await page.locator('nav[aria-label="Workers"] button[data-worker="Stager"]').click({ timeout: 30_000 });
    const card = page.locator("[data-stage-card]");
    const drawn = await card.first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
    const text = drawn ? await card.first().innerText() : "";
    if (check("card", drawn && text.includes(TITLE), `no stage card titled "${TITLE}" in Stager's conversation; drew ${JSON.stringify(text)}`)) {
      evidence(`card: ${JSON.stringify(text.replace(/\s+/g, " "))}`);
    }
    await page.screenshot({ path: join(dir, "conversation.png") });
    evidence(`title ${TITLE}, screenshot ${join(dir, "conversation.png")}`);
    const replies = await page.locator('[data-entry="assistant"]').count();
    if (check("reply", replies > 0, "Stager's reply isn't drawn as Workstation's message line")) evidence(`reply: ${replies} assistant line(s)`);
  })
  .run();
