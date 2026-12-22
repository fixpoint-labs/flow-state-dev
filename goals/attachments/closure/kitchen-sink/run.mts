/**
 * The closure's legs in Kitchen Sink (FIX-2565): Flow State chat and the
 * Claude Code, Codex and Cursor pages, each walked by `../legs.mts` →
 * `walkSurface` in one real browser against `next dev`, one goal-DSL leg per
 * page, named by its tag (`ks-fs`, `ks-cc`, `ks-cx`, `ks-cu`).
 *
 *   Host:  `next dev` on its own default store (SQLite, the app's
 *          `.flow-state/data/app`; the app honours a scratch store file only in test
 *          mode, which the closure refuses), its harness worktrees cut from a
 *          scratch checkout, `KITCHEN_SINK_REAL_HARNESS=1`. The restart stops
 *          the server's process group and starts it again on the same store.
 *   Model: Flow State's own (through the AI Gateway), each harness's own
 *          default on this machine's sign-in. A mode the picker says is
 *          unavailable, or whose model or harness can't run here, is named
 *          and not run: a FAIL at `<tag>:host`. A walk that throws is a FAIL
 *          at `<tag>:threw`, and the next page is still walked.
 *
 * Control: `GOAL_CONTROL=strip-file-parts`, planted by the run itself, must
 * fail `names-both` and `code-word` on every page.
 *
 * Run:  PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/attachments/closure/kitchen-sink/run.mts
 *       GOAL_CONTROL=strip-file-parts
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { KITCHEN_SINK, intentFreeEnv, sleep } from "../../../lib/index.mts";
import { goal } from "../../../lib/goal.mts";
import { launchChromium } from "../../../lib/playwright.mts";
import type { Host, StartHostOptions } from "../../../lib/server.mts";
import { STRIP_FILE_PARTS, draw, harnessReadiness, missingModel, plantControl, refuseStubs, stripFileParts, walkSurface, type Surface } from "../legs.mts";

refuseStubs();
const PORT = Number(process.env.GOAL_KS_PORT ?? 3055);
const ORIGIN = `http://127.0.0.1:${PORT}`;

const MODES = [
  { id: "flow-state", tag: "ks-fs", label: "Flow State", harness: undefined },
  { id: "claude-code", tag: "ks-cc", label: "Claude Code", harness: "claude-code" },
  { id: "codex", tag: "ks-cx", label: "Codex", harness: "codex" },
  { id: "cursor", tag: "ks-cu", label: "Cursor", harness: "cursor" },
] as const;

/** The checkout a harness session's worktree is cut from: one commit, never this repository. */
function scratchCheckout(scratch: string): string {
  const repo = join(scratch, "repo");
  if (existsSync(join(repo, ".git"))) return repo;
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, "README.md"), "A throwaway repository for the attachments closure.\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: repo });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "Start");
  return repo;
}

/**
 * `next dev` on the app's own store, started by the leg context's `host` (its stop deferred), and
 * the restart: stop the server's whole process group, wait until the port is free, start it again.
 */
async function serve(scratch: string, host: (options: StartHostOptions) => Promise<Host>): Promise<() => Promise<void>> {
  const env = intentFreeEnv(process.env, {
    NODE_ENV: "development",
    KITCHEN_SINK_REAL_HARNESS: "1",
    KITCHEN_SINK_HARNESS_WORKSPACE: scratchCheckout(scratch),
    XDG_STATE_HOME: join(scratch, "state"),
    GOAL_CONTROL: "",
  });
  const start = () =>
    host({
      name: "setup: next dev",
      command: "pnpm",
      args: ["exec", "next", "dev", "--port", String(PORT)],
      cwd: KITCHEN_SINK,
      env,
      port: PORT,
      ready: "/api/flows",
      timeoutMs: 240_000,
    });
  let server = await start();
  return async () => {
    server.stop();
    for (let i = 0; i < 100 && (await fetch(`${ORIGIN}/api/flows`).then(() => true, () => false)); i += 1) await sleep(200);
    server = await start();
  };
}

const box = (page: Page) => page.locator('[data-testid="message-input"]:visible').first();

function surfaceOf(mode: (typeof MODES)[number], restart: () => Promise<void>): Surface {
  return {
    tag: mode.tag,
    label: mode.label,
    box,
    replyScope: (page) => page.locator('[data-testid="conversation"]:visible').first(),
    origin: () => ORIGIN,
    restart,
    async open(page) {
      await page.goto(`${ORIGIN}/${mode.id}`, { timeout: 300_000 });
      if (mode.id !== "flow-state") await page.getByTestId("new-session").click();
      for (const end = Date.now() + 120_000; !(await box(page).isEnabled().catch(() => false)); await page.waitForTimeout(250)) {
        if (Date.now() > end) throw new Error(`${mode.label}: the message box never became ready`);
      }
    },
  };
}

let built = goal("attachments › closure › it walks Kitchen Sink's four chats", { model: "Flow State's own; each harness's default", issue: "FIX-2565" })
  .control(STRIP_FILE_PARTS, { mustFail: MODES.flatMap((mode) => stripFileParts(mode.tag)) })
  .setup(async ({ control, scratch, defer, host, say }) => {
    defer(plantControl(control));
    const d = draw();
    say(`words ${d.words.join(", ")}; code word ${d.codeWord}${control ? `; control ${control}` : ""}`);
    const ready = await harnessReadiness();
    const restart = await serve(scratch, host);
    const browser = await launchChromium();
    defer(() => browser.close());
    const picker = await browser.newPage();
    await picker.goto(`${ORIGIN}/`, { timeout: 300_000 });
    return { d, ready, restart, browser, picker };
  });
for (const mode of MODES) {
  built = built.leg(mode.tag, `${mode.label} takes images and a PDF, and refuses what it can't take`, async (ctx) => {
    const { d, ready, restart, browser, picker, fail } = ctx;
    const card = picker.locator(`[data-mode-id="${mode.id}"]`);
    await card.waitFor({ timeout: 60_000 });
    const why =
      (await card.getAttribute("data-available")) !== "true"
        ? `the picker says ${mode.label} is unavailable: ${(await card.getByTestId("mode-reason").textContent().catch(() => null)) ?? "(no reason drawn)"}`
        : mode.harness === undefined
          ? missingModel()
          : ready[mode.harness];
    if (why !== undefined) return void fail("host", `not run: ${why}`);
    const page = await browser.newPage();
    try {
      await walkSurface(page, surfaceOf(mode, restart), d, ctx);
    } catch (error) {
      // One page's throw is its own FAIL: the next page is still walked.
      fail("threw", error instanceof Error ? error.message.split("\n")[0]! : String(error));
    } finally {
      await page.close();
    }
  });
}
await built.run();
