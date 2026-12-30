/**
 * Goal check: Workstation can be driven from the keyboard (FIX-2401).
 * See goal.md.
 *
 * One leg, one browser, no model turn:
 *
 *   b  the Workstation lab: ⌘K a teammate, Alt+↓, hire by keys, fire by keys
 *
 * The app's pages are built from a scratch copy of its source (a control's
 * patch lands only in that copy, printed), and it boots on a fresh data
 * folder. The run never calls `click()` and fails the step any browser dialog
 * box opens in.
 *
 * Run:     PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workforce-apps/keyboard-first/run.mts
 * Control: GOAL_CONTROL=<name>, same command (goal.md → Controls). A control run
 *          must FAIL exactly at its own steps (`--list` names them).
 *
 * Step b1 is leg b's tag `b:1`, and so on. A leg whose setup throws fails each of
 * its steps that never ran.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { startWorkstation } from "../../workstation-lab/lab.mts";
import { REPO_ROOT, goalTmpDir, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const WORKSTATION = repoPath("packages", "workstation");
const SCRATCH = goalTmpDir("keyboard-first");
const say = (s: string) => console.error(`[keyboard-first] ${s}`);
const NODE_ENV_AT_LOAD = process.env.NODE_ENV;

// ---- the steps, and what each control must fail --------------------------------

const STEPS = {
  b1: "b: ⌘K a teammate's name: its conversation is open and its composer active",
  b2: "b: Alt+↓ opens the next teammate",
  b3: "b: a teammate hired from ⌘K by keys joins the roster, opened",
  b4: "b: Fire by keys: the inline row with Keep focused; Keep keeps it; Fire removes it",
} as const;
type StepId = keyof typeof STEPS;

/** One scratch edit to an app's source, for a control. */
interface Patch {
  file: string;
  from: string | RegExp;
  to: string;
  why: string;
}

const CONTROLS: Record<string, { patches: Patch[]; fails: StepId[] }> = {
  "no-composer-focus": {
    patches: [
      { file: "src/components/App.tsx", from: "if (sessionId !== undefined) focusComposer(sessionId);", to: "void sessionId;", why: "a pick no longer focuses the teammate's composer" },
    ],
    fails: ["b1"],
  },
  "browser-confirm": {
    patches: [
      {
        file: "src/components/Conversation.tsx",
        from: 'setPanel("fire");',
        to: "if (window.confirm(`Fire ${worker.name}? It leaves your roster; this conversation stays readable.`)) void onFire();",
        why: "Fire asks with a browser confirm box",
      },
    ],
    fails: ["b4"],
  },
};

/** A step's tag under its leg: step b1 is leg b's `1`, so `b:1`. */
const tagOf = (id: StepId) => `${id[0]}:${id.slice(1)}`;

// ---- the record ----------------------------------------------------------------

/** Each step's notes; a step with a FAIL note is red, one with only PASS is green, one never run is missing. */
const record = new Map<StepId, string[]>();
let current: StepId | undefined;
/** The page the leg drives, for a screenshot of a red step. */
let shown: Page | undefined;
const failStep = (id: StepId, why: string) => record.set(id, [...(record.get(id) ?? []), `FAIL ${why}`]);

/** Run one step: the first broken expectation fails it, and the leg goes on to the next step. */
async function step(id: StepId, body: () => Promise<string | void>) {
  current = id;
  say(`${id} ${STEPS[id]}`);
  try {
    const seen = await body();
    if (!(record.get(id) ?? []).some((n) => n.startsWith("FAIL"))) record.set(id, [`PASS${seen ? ` ${seen}` : ""}`]);
  } catch (error) {
    failStep(id, (error as Error).message.split("\n")[0]!.slice(0, 400));
  } finally {
    if ((record.get(id) ?? []).some((n) => n.startsWith("FAIL"))) await shown?.screenshot({ path: join(SCRATCH, "shots", `${id}.png`) }).catch(() => undefined);
    current = undefined;
  }
}

/** A broken expectation. */
function expect(ok: boolean, why: string): asserts ok {
  if (!ok) throw new Error(why);
}

/** Every browser dialog box fails the step it opened in; it is dismissed so the page goes on. */
function refuseDialogs(page: Page, leg: "b") {
  shown = page;
  page.on("dialog", (dialog) => {
    failStep(current ?? (`${leg}1` as StepId), `a browser ${dialog.type()} box opened: "${dialog.message()}"`);
    void dialog.dismiss().catch(() => undefined);
  });
}

// ---- the page, read ------------------------------------------------------------

/** What has focus: its tag, its attributes the steps read, and its text. */
type Focused = { tag: string; text: string; label: string | null; testId: string | null; composer: string | null; sessionId: string | null; workerId: string | null; inDialog: boolean; inJump: boolean; inView: boolean };
const focused = (page: Page): Promise<Focused> =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const box = el?.getBoundingClientRect();
    return {
      tag: el?.tagName.toLowerCase() ?? "none",
      text: (el?.textContent ?? "").trim().slice(0, 80),
      label: el?.getAttribute("aria-label") ?? null,
      testId: el?.getAttribute("data-testid") ?? null,
      composer: el?.hasAttribute("data-composer") ? "yes" : null,
      sessionId: el?.getAttribute("data-session-id") ?? null,
      workerId: el?.getAttribute("data-worker-id") ?? null,
      inDialog: el?.closest('[role="dialog"]') !== null && el?.closest('[role="dialog"]') !== undefined,
      inJump: el?.closest('[data-testid="jump-dialog"]') !== null && el?.closest('[data-testid="jump-dialog"]') !== undefined,
      inView: box !== undefined && box.bottom > 0 && box.top < window.innerHeight && box.width > 0,
    };
  });
const describe = (f: Focused) => `<${f.tag}>${f.text === "" ? "" : ` "${f.text}"`}${f.sessionId === null ? "" : ` [session ${f.sessionId}]`}`;

/** Wait until `test` holds of what has focus, or say what had focus instead. */
async function focusBecomes(page: Page, test: (f: Focused) => boolean, what: string, ms = 5_000) {
  let last: Focused | undefined;
  for (const until = Date.now() + ms; Date.now() < until; await page.waitForTimeout(100)) {
    last = await focused(page);
    if (test(last)) return last;
  }
  throw new Error(`${what}; focus is on ${last === undefined ? "nothing" : describe(last)}`);
}

/** Wait for a condition the page states. */
async function until(page: Page, fn: () => boolean, what: string, ms = 10_000) {
  await page.waitForFunction(fn, undefined, { timeout: ms }).catch(() => {
    throw new Error(what);
  });
}

/** Tab (or Shift+Tab) until `test` holds of what has focus, at most `max` presses. */
async function tabTo(page: Page, test: (f: Focused) => boolean, what: string, back = false, max = 40) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
    if (test(await focused(page))) return;
  }
  throw new Error(`${max} ${back ? "Shift+Tabs" : "Tabs"} never reached ${what}`);
}

/** Open the page's palette from where focus is, and type `query` into it. */
async function palette(page: Page, query: string) {
  // A dialog still closing would take ⌘K as its own toggle.
  await page.waitForFunction(() => document.querySelector('[role="dialog"]') === null, undefined, { timeout: 3_000 }).catch(() => undefined);
  await page.keyboard.press("ControlOrMeta+k");
  await focusBecomes(page, (f) => f.inDialog && f.tag === "input", "⌘K opened no palette with its input focused");
  await page.keyboard.type(query);
  await page.waitForTimeout(300);
}

// ---- builds ----------------------------------------------------------------------

/** Apply `patches` to the copy at `root`; a patch that matches nothing throws. */
function applyPatches(root: string, patches: readonly Patch[], name: string): string[] {
  const diff: string[] = [];
  for (const patch of patches) {
    const path = join(root, patch.file);
    const before = readFileSync(path, "utf8");
    const after = before.replace(patch.from, patch.to);
    if (after === before) throw new Error(`setup [${name}]: ${patch.why}, but ${patch.file} has nothing to patch (looked for ${String(patch.from)})`);
    writeFileSync(path, after);
    diff.push(`${name} ${patch.file}: ${patch.why}\n    - ${String(patch.from).slice(0, 160)}\n    + ${patch.to.slice(0, 160)}`);
  }
  return diff;
}

/**
 * A lab's pages built from a scratch copy of its source with `patches` applied
 * (Tailwind reads class names off the files on disk, so a patch lands in a copy,
 * never the checkout).
 */
function buildLabCopy(lab: string, name: string, patches: readonly Patch[]): { pages: string; diff: string[] } {
  const root = join(SCRATCH, name, "source");
  cpSync(lab, root, { recursive: true, filter: (src) => !/[/\\](node_modules|dist-client|\.flow-state)$/.test(src) });
  symlinkSync(join(lab, "node_modules"), join(root, "node_modules"));
  const tsconfig = join(root, "tsconfig.json");
  writeFileSync(tsconfig, readFileSync(tsconfig, "utf8").replace('"../../tsconfig.base.json"', JSON.stringify(join(REPO_ROOT, "tsconfig.base.json"))));
  // The copy sits outside the workspace: what its build config reaches by `../..` is the checkout.
  const vite = join(root, "vite.config.ts");
  writeFileSync(
    vite,
    readFileSync(vite, "utf8")
      .replace('"../../scripts/build-inputs.mjs"', JSON.stringify(join(REPO_ROOT, "scripts", "build-inputs.mjs")))
      .replace('fileURLToPath(new URL("../..", import.meta.url))', JSON.stringify(REPO_ROOT)),
  );
  const diff = applyPatches(root, patches, name);
  const pages = join(SCRATCH, name, "pages");
  const built = spawnSync(join(lab, "node_modules", ".bin", "vite"), ["build", "--config", join(root, "vite.config.ts"), "--outDir", pages, "--emptyOutDir", "--logLevel", "error"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (built.status !== 0) throw new Error(`setup [${name}]: vite build failed: ${(built.stderr || built.stdout).slice(-1500)}`);
  return { pages, diff };
}

/** Vite leaves `NODE_ENV=production` behind, which every app this run boots would inherit. */
function restoreNodeEnv() {
  if (NODE_ENV_AT_LOAD === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = NODE_ENV_AT_LOAD;
}

// ---- leg b: the Workstation lab ----------------------------------------------------

async function legB(browser: Browser, pages: string) {
  const dir = join(SCRATCH, "b");
  mkdirSync(dir, { recursive: true });
  const lab = await startWorkstation(dir, "u_keys", {}, join(dir, "workdir"), pages);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    refuseDialogs(page, "b");
    await page.goto(lab.origin);
    const rows = page.locator('nav[aria-label="Workers"] button[data-worker]');
    await rows.first().waitFor({ timeout: 30_000 });
    await until(page, () => document.querySelector('nav[aria-label="Workers"] button[aria-current="true"]') !== null, "the lab opened on no teammate");
    const names = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-worker") ?? ""));
    expect(names.length >= 3, `the roster lists ${names.length} teammates; the leg needs three`);
    const heading = () => page.locator('main[aria-label="Conversation"] h1').innerText().catch(() => "(none)");
    const headingIs = (name: string) => page.waitForFunction((n) => document.querySelector('main[aria-label="Conversation"] h1')?.textContent === n, name, { timeout: 5_000 }).catch(() => undefined);

    /** Put the cursor out of the composer: on the rail, which is always there. */
    const away = () => page.locator("[data-rail-sidebar]").first().focus();
    await step("b1", async () => {
      const target = names[1]!;
      await away();
      await palette(page, target);
      // A role can name another teammate ("asks researcher…"), so arrow down to the one asked for, as a person would.
      for (let i = 0; i < 10; i += 1) {
        const highlighted = await page.locator('[role="dialog"] [cmdk-item][data-selected="true"]').innerText().catch(() => "");
        if (highlighted.trim().startsWith(target)) break;
        await page.keyboard.press("ArrowDown");
      }
      await page.keyboard.press("Enter");
      await headingIs(target);
      expect((await heading()) === target, `⌘K "${target}" opened "${await heading()}"`);
      const f = await focusBecomes(page, (x) => x.composer === "yes" && x.sessionId !== null, `${target}'s composer is not active`);
      return `${target} opened, composer active on session ${f.sessionId}`;
    });

    await step("b2", async () => {
      // Alt+↓ steps the list that is open, so open the one the teammate open now is in, by keys.
      const inSessions = await page.locator(`[data-sessions-sidebar] button[data-worker="${await heading()}"]`).count();
      const tab = page.locator(`[data-rail-sidebar="${inSessions === 0 ? "direct-reports" : "sessions"}"]`);
      await tab.focus();
      if ((await tab.getAttribute("aria-pressed")) !== "true") await page.keyboard.press("Enter");
      // From the teammate open now (names[1] when b1 passed), the next one down.
      const from = await heading();
      const open = await rows.evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => e.getAttribute("data-worker") ?? ""));
      const want = open[open.indexOf(from) + 1];
      expect(want !== undefined, `no teammate below "${from}"`);
      await page.keyboard.press("Alt+ArrowDown");
      await headingIs(want);
      expect((await heading()) === want, `Alt+↓ from "${from}" opened "${await heading()}", not "${want}"`);
    });

    const hired = "keysgoal";
    await step("b3", async () => {
      await away();
      await palette(page, "Hire");
      await page.keyboard.press("Enter");
      await focusBecomes(page, (f) => f.label === "Teammate name", "*Hire a teammate* put focus on no hire form");
      await page.keyboard.type(hired);
      await page.keyboard.press("Tab");
      await page.keyboard.type("Checks the keys");
      await page.keyboard.press("Tab");
      await page.keyboard.type("Answer in one line.");
      await tabTo(page, (f) => f.tag === "button" && f.text === "Hire", "the Hire button");
      await page.keyboard.press("Enter");
      await page.locator(`nav[aria-label="Workers"] button[data-worker="${hired}"]`).waitFor({ timeout: 30_000 }).catch(() => {
        throw new Error(`${hired} never joined the roster`);
      });
      await headingIs(hired);
      expect((await heading()) === hired, `after the hire "${await heading()}" is open, not ${hired}`);
    });

    await step("b4", async () => {
      expect((await heading()) === hired, `${hired} is not open to fire`);
      const more = `More for ${hired}`;
      // The header's details hold ⋯, whose menu holds Fire.
      const findFire = async () => {
        await away();
        await page.keyboard.press("/");
        await focusBecomes(page, (f) => f.composer === "yes", "`/` did not focus the composer");
        // Open still after Keep, the details' own ⋯ comes first.
        await tabTo(page, (f) => f.label === more || f.label === `Details for ${hired}`, "the header", true);
        if ((await focused(page)).label !== more) {
          await page.keyboard.press("Enter");
          await tabTo(page, (f) => f.label === more, "the header's ⋯");
        }
        await page.keyboard.press("Enter");
        await focusBecomes(page, (f) => f.text === `Fire ${hired}`, "⋯ opened with focus off Fire");
        await page.keyboard.press("Enter");
      };
      const row = page.locator(`[role="group"][aria-label="Fire ${hired}?"]`);
      await findFire();
      await row.waitFor({ timeout: 5_000 }).catch(() => {
        throw new Error("Fire showed no inline row asking first");
      });
      await focusBecomes(page, (f) => f.tag === "button" && f.text === "Keep", "the Fire row opened with focus off Keep");
      await page.keyboard.press("Enter");
      await row.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {
        throw new Error("Keep left the Fire row open");
      });
      expect((await page.locator(`nav[aria-label="Workers"] button[data-worker="${hired}"]`).count()) === 1, `Keep took ${hired} off the roster`);
      await focusBecomes(page, (f) => f.label === more || f.label === `Details for ${hired}`, "Keep left focus off the header");
      await findFire();
      await row.waitFor({ timeout: 5_000 });
      await page.keyboard.press("Shift+Tab");
      await focusBecomes(page, (f) => f.tag === "button" && f.text === "Fire" && f.inDialog === false, "Shift+Tab from Keep is not the row's Fire");
      await page.keyboard.press("Enter");
      await page.locator(`nav[aria-label="Workers"] button[data-worker="${hired}"]`).waitFor({ state: "detached", timeout: 30_000 }).catch(() => {
        throw new Error(`firing left ${hired} on the roster`);
      });
      return "Keep kept it; Fire removed it; no browser box";
    });
  } finally {
    await context.close();
    stopProcessGroup(lab.child);
  }
}

// ---- the run -----------------------------------------------------------------------

/** Grades leg `leg`'s steps from the record: a step with a FAIL note, or one that never ran, is red. */
function grade(ctx: LegContext, leg: string, setupError?: string) {
  for (const id of Object.keys(STEPS) as StepId[]) {
    if (!id.startsWith(leg)) continue;
    const notes = record.get(id) ?? [`FAIL never ran${setupError === undefined ? "" : ` (leg ${leg} setup: ${setupError})`}`];
    if (notes.some((n) => n.startsWith("FAIL"))) ctx.fail(id.slice(1), `${STEPS[id]}: ${notes.join(" / ")}`);
    else ctx.evidence(`${id.slice(1)} ${notes.join(" / ")}`);
  }
}

let goalRun = goal("workforce-apps › the Workstation is keyboard-first", { model: "none", issue: "FIX-2401" });
// Each patches the app's scratch copy before its build: switches this file reads.
for (const [name, spec] of Object.entries(CONTROLS)) goalRun = goalRun.control(name, { mustFail: spec.fails.map(tagOf) });
await goalRun
  .setup(async ({ control, evidence, defer }) => {
    say(`scratch ${SCRATCH}${control === "" ? "" : `; control ${control}`}`);
    const { pages, diff } = buildLabCopy(WORKSTATION, "workstation", CONTROLS[control]?.patches ?? []);
    restoreNodeEnv();
    if (diff.length > 0) {
      say(`patched:\n  ${diff.join("\n  ")}`);
      evidence(`patched: ${diff.join("; ")}`);
    }
    const browser = await launchChromium();
    defer(() => browser.close());
    return { browser, pages };
  })
  .leg("b", "the Workstation lab, by keys", async (ctx) => {
    const error = await legB(ctx.browser, ctx.pages).then(() => undefined, (e: Error) => e.message.slice(0, 600));
    grade(ctx, "b", error);
  })
  .run();
