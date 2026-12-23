/**
 * The closure's legs in the Claude Code-style lab (FIX-2565): its main
 * session, walked by `../legs.mts` → `walkSurface` in a real browser against
 * the lab served by `fsdev dev` on its built pages, in one goal-DSL leg
 * tagged `cc-style`.
 *
 *   Host:  `goals/claude-code-style-lab/lab.mts` → `startLab`, its SQLite data
 *          folder in scratch, a scratch repository as the project. The
 *          restart stops the lab's process group and serves it again on the
 *          same data folder and port.
 *   Model: the lab's own (`CLAUDE_CODE_STYLE_MODEL`, through the AI Gateway);
 *          coding runs on Claude Code's own sign-in. Not run, and a FAIL at
 *          `cc-style:host`, when either can't run here.
 *
 * Control: `GOAL_CONTROL=strip-file-parts`, planted by the run itself, must
 * fail `names-both`, `code-word` and `coding`.
 *
 * Run:  PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/attachments/closure/claude-code-style/run.mts
 *       GOAL_CONTROL=strip-file-parts
 */
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { Page } from "playwright";
import { stopProcessGroup } from "../../../lib/index.mts";
import { goal } from "../../../lib/goal.mts";
import { launchChromium } from "../../../lib/playwright.mts";
import { buildPages, makeRepository, openSessionOn, sleep, startLab } from "../../../claude-code-style-lab/lab.mts";
import { STRIP_FILE_PARTS, draw, harnessReadiness, missingModel, plantControl, refuseStubs, stripFileParts, walkCodingHandOff, walkSurface, type Surface } from "../legs.mts";

refuseStubs();
const USER = "u_closure";
const MODEL = process.env.CLAUDE_CODE_STYLE_MODEL ?? "openai/gpt-5.4";

await goal("attachments › closure › it walks the Claude Code-style lab", { model: MODEL, issue: "FIX-2565" })
  .control(STRIP_FILE_PARTS, { mustFail: stripFileParts("cc-style", "coding") })
  .leg("cc-style", "the main session takes images and a PDF, and hands the images to a Claude Code run", async (ctx) => {
    const { control, scratch, fail, evidence, defer } = ctx;
    const blocked = [missingModel(MODEL), (await harnessReadiness())["claude-code"]].filter((r): r is string => r !== undefined);
    if (blocked.length > 0) return void blocked.forEach((r) => fail("host", `not run: ${r}`));
    defer(plantControl(control));
    const d = draw();
    const data = join(scratch, "data");
    const repo = makeRepository(join(scratch, "repo"), { "NOTES.md": "# Notes\n" });
    const port = 45_000 + Math.floor(Math.random() * 10_000);
    const env = { CLAUDE_CODE_STYLE_REPOSITORIES: repo };
    buildPages();
    let lab = await startLab(data, USER, env, undefined, port);
    defer(() => stopProcessGroup(lab.child));
    const fsd = () => createClient({ userId: USER, baseUrl: lab.origin });
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    let opened = 0;
    const box = (p: Page) => p.getByRole("textbox", { name: "Message the main session" });
    const surface: Surface = {
      tag: "cc-style",
      label: "Claude Code-style lab",
      box,
      origin: () => lab.origin,
      async open(p) {
        await p.goto(lab.origin);
        opened += 1;
        await openSessionOn(p, fsd(), USER, `closure-${opened}`, repo);
      },
      // The task's card in the Background tasks pane opens its sheet; only the run's work below the header counts,
      // never the title and goal the filer wrote there.
      async openCodingTask(p, timeout) {
        const card = p.getByRole("complementary", { name: "Background tasks" }).locator("button[data-task-status]").first();
        if (!(await card.waitFor({ timeout }).then(() => true, () => false))) return null;
        await card.click();
        const sheet = p.getByRole("dialog", { name: /^Work: / });
        return { work: sheet.locator("header ~ div"), brief: sheet.locator("header") };
      },
      async restart() {
        stopProcessGroup(lab.child);
        for (let i = 0; i < 100 && (await fetch(lab.origin).then(() => true, () => false)); i += 1) await sleep(200);
        lab = await startLab(data, USER, env, undefined, port);
      },
    };
    await walkSurface(page, surface, d, ctx);
    // The main session hands the line's images to a Claude Code run (`desk.coder`).
    const words = await walkCodingHandOff(page, surface, "the coder", ctx, d.words);
    evidence(`coding ${words.join("/")}`);
  })
  .run();
