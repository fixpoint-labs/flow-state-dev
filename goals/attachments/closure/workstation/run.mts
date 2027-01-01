/**
 * The closure's legs in the Workstation lab (FIX-2565): the Chief of Staff's
 * conversation (a generator teammate), walked by `../legs.mts` →
 * `walkSurface`, then a coding teammate: the Chief of Staff hands the line's
 * images to a Claude Code task, and the report the conversation draws names
 * both words. One real browser against the lab served by `fsdev dev` on its
 * built pages, in one goal-DSL leg tagged `workstation`.
 *
 *   Host:  `goals/workstation-lab/lab.mts` → `startWorkstation`, its SQLite store
 *          and an empty git checkout as the working folder in scratch. The
 *          restart stops the lab's process group and serves it again on the
 *          same store and port.
 *   Model: the lab's own (`WORKSTATION_MODEL`, through the AI Gateway); the
 *          coding teammate on Claude Code's own sign-in. Not run, and a FAIL
 *          at `workstation:host`, when either can't run here.
 *
 * A teammate holds one long conversation, so `open` returns to it: each leg
 * reads only what is drawn after its own line.
 *
 * Control: `GOAL_CONTROL=strip-file-parts`, planted by the run itself, must
 * fail `names-both`, `code-word` and `coding`.
 *
 * Run:  PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/attachments/closure/workstation/run.mts
 *       GOAL_CONTROL=strip-file-parts
 */
import { execFileSync } from "node:child_process";
import type { Page } from "playwright";
import { REPO_ROOT, stopProcessGroup } from "../../../lib/index.mts";
import { goal } from "../../../lib/goal.mts";
import { launchChromium } from "../../../lib/playwright.mts";
import { sleep, startWorkstation } from "../../../workstation-lab/lab.mts";
import { STRIP_FILE_PARTS, draw, harnessReadiness, missingModel, plantControl, refuseStubs, stripFileParts, walkCodingHandOff, walkSurface, type Surface } from "../legs.mts";

refuseStubs();
const USER = "u_closure";
const LEAD = "teammates.chief-of-staff";
const LEAD_NAME = "Chief of Staff";
const MODEL = process.env.WORKSTATION_MODEL ?? "openai/gpt-6-luna";

await goal("attachments › closure › it walks the Workstation lab", { model: MODEL, issue: "FIX-2565" })
  .control(STRIP_FILE_PARTS, { mustFail: stripFileParts("workstation", "coding") })
  .leg("workstation", "the Chief of Staff takes images and a PDF, and hands the images to the Claude Code teammate", async (ctx) => {
    const { control, scratch, fail, evidence, defer } = ctx;
    const blocked = [missingModel(MODEL), (await harnessReadiness())["claude-code"]].filter((r): r is string => r !== undefined);
    if (blocked.length > 0) return void blocked.forEach((r) => fail("host", `not run: ${r}`));
    defer(plantControl(control));
    const d = draw();
    execFileSync("pnpm", ["--filter", "@flow-state-dev/workstation", "build"], { cwd: REPO_ROOT, stdio: "ignore" });
    const port = 46_000 + Math.floor(Math.random() * 9_000);
    let lab = await startWorkstation(scratch, USER, {}, undefined, undefined, port);
    defer(() => stopProcessGroup(lab.child));
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    const surface: Surface = {
      tag: "workstation",
      label: "Workstation lab",
      box: (p: Page) => p.getByLabel(`Message ${LEAD_NAME}`),
      replyScope: (p: Page) => p.getByRole("main", { name: "Conversation" }),
      // The task's card in the conversation opens its popup; only its Result box, never the title the filer wrote, counts.
      async openCodingTask(p, timeout) {
        const card = p.getByRole("main", { name: "Conversation" }).locator("[data-entry=task] button[aria-label]:not([aria-expanded])").last();
        if (!(await card.waitFor({ timeout }).then(() => true, () => false))) return null;
        await card.click();
        const popup = p.getByRole("dialog").last();
        // The goal the filer wrote is drawn as the run's first step, not in the header.
        await popup.locator('[data-step="given"]').first().waitFor({ timeout }).catch(() => undefined);
        return { work: popup.locator('[data-step="result"]'), brief: popup.locator('header, [data-step="given"]') };
      },
      origin: () => lab.origin,
      async open(p) {
        if (!p.url().startsWith(lab.origin)) await p.goto(lab.origin);
        await p.locator(`nav[aria-label="Workers"] [data-worker="${LEAD}"]`).click();
        await p.getByLabel(`Message ${LEAD_NAME}`).waitFor({ timeout: 30_000 });
      },
      async restart() {
        stopProcessGroup(lab.child);
        for (let i = 0; i < 100 && (await fetch(lab.origin).then(() => true, () => false)); i += 1) await sleep(200);
        lab = await startWorkstation(scratch, USER, {}, undefined, undefined, port);
      },
    };
    await walkSurface(page, surface, d, ctx);
    const words = await walkCodingHandOff(page, surface, "Claude Code", ctx, d.words);
    evidence(`coding ${words.join("/")}`);
  })
  .run();
