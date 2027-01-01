/**
 * Goal check: an app made in Artifacts keeps what the person enters in it: after a reload with no
 * wait, after Workstation restarts, and in a fresh browser at a new address. See goal.md.
 *
 * Model-free, real path. The artifacts plugin (this checkout's `plugins/artifacts`) is packed and
 * added by the real `add`, Workstation is served over a fresh folder, a fixture app is kept as an
 * artifact, and headless Chromium opens its page and presses the app's own *Log update* button.
 * What is graded is what the app draws in its box, read back through both of its frames.
 *
 *   pnpm tsx goals/artifact-app-data/keeps-what-an-app-saves/run.mts
 *   GOAL_CONTROL=memory-only   the frame's storage as it was before (forgotten on reload)
 *   GOAL_CONTROL=browser-only  the page's own browser storage in the server's place
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import type { Page } from "playwright";
import { REPO_ROOT, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { serveWorkstationFolder, workstationFolder, type ServedWorkstation } from "../../workstation-lab/lab.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
/** The pack-and-add driver the plugin goals share. */
const DRIVER_DIR = join(REPO_ROOT, "goals", "workstation-lab", "a-folder-worker-joins-the-team", "fixture");
const USER = "u_goal";
const LONG = 150_000;

const fixture = (name: string) => readFileSync(join(FIXTURE, name), "utf8");
/** A word only this run's entries carry. */
const WORD = `run${randomInt(1_000, 10_000)}`;

const ALL = ["a:reload", "a:restart", "a:fresh", "a:many", "a:apart", "a:version"];

/** Replace `from` by `to` in `file` of the plugin copy, or stop: a control that patched nothing proves nothing. */
function patch(file: string, from: string, to: string, why: string): void {
  const before = readFileSync(file, "utf8");
  const after = before.replace(from, to);
  if (after === before) throw new Error(`setup: ${why}, but ${file} holds nothing to patch (looked for ${from.slice(0, 80)})`);
  writeFileSync(file, after);
}

/** The page's own browser storage, in the place of the server's record: what the control stands for. */
const BROWSER_ONLY = `export function useKept(artifact: string | undefined) {
  const data = artifact === undefined ? undefined : (JSON.parse(localStorage.getItem("artifact-data:" + artifact) ?? "{}") as Data);
  return { data, failed: undefined, retry: () => undefined };
}
export function useKeeper(artifact: string | undefined, write: boolean, start: Data | undefined, _said: (text: string) => void) {
  const mirror = useRef<Data>(start ?? {});
  const keep = useCallback(
    (changes: readonly DataChange[]) => {
      if (!write || artifact === undefined) return;
      mirror.current = applyData(mirror.current, changes);
      localStorage.setItem("artifact-data:" + artifact, JSON.stringify(mirror.current));
    },
    [artifact, write],
  );
  const clear = useCallback(async () => {
    mirror.current = {};
    localStorage.removeItem("artifact-data:" + artifact);
  }, [artifact]);
  return { keep, clear, mirror };
}

`;

await goal("artifact-app-data › an app keeps what it saves", { model: "n/a", issue: "FIX-3516" })
  .control("memory-only", { mustFail: ALL })
  // `a:apart` ends by reading the tracker, whose entries from the fresh browser are not there either: a co-failure, not a second thing it proves.
  .control("browser-only", { mustFail: ["a:fresh", "a:many", "a:version"], alsoRed: ["a:apart"] })
  .setup(async ({ scratch: dir, control, defer, say }) => {
    const workdir = join(dir, "workdir");
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
    const env = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: USER });
    const driver = (...args: string[]) => JSON.parse(execFileSync(TSX, [join(DRIVER_DIR, "driver.mts"), ...args], { env, encoding: "utf8", cwd: DRIVER_DIR }).trim().split("\n").at(-1)!) as { ok: boolean; result?: { file: string }; error?: string };

    // The plugin as this checkout has it; a control degrades the one place it keeps what an app saves.
    const plugin = join(dir, "plugin");
    cpSync(join(REPO_ROOT, "plugins", "artifacts"), plugin, { recursive: true });
    if (control === "memory-only") {
      patch(
        join(plugin, "ui", "frame.ts"),
        'value:store(${keep ? `Object.entries(JSON.parse(${literal(JSON.stringify(keep.data))}))` : "[]"},${keep?.write ? LIMITS.data : 0})',
        "value:store([],0)",
        "the frame's storage starts empty and tells no one",
      );
      say("control: the frame's storage starts empty, tells no one and keeps nothing (as before)");
    }
    if (control === "browser-only") {
      const file = join(plugin, "ui", "api.ts");
      const text = readFileSync(file, "utf8");
      const from = text.indexOf("/**\n * What the app of artifact `artifact` kept, read each time");
      const to = text.indexOf("/** Typing may pause this long");
      if (from < 0 || to < from) throw new Error("setup: the control found no useKept and useKeeper in ui/api.ts");
      writeFileSync(file, text.slice(0, from) + BROWSER_ONLY + text.slice(to));
      say("control: what an app keeps goes to the page's own browser storage, and the server's record is never used");
    }
    const packed = driver("pack", plugin, join(dir, "packed"));
    if (!packed.ok) throw new Error(`setup: pack: ${packed.error}`);
    const added = driver("add", packed.result!.file, workdir, "user");
    if (!added.ok) throw new Error(`setup: add: ${added.error}`);

    const state: { lab: ServedWorkstation; served: number } = { lab: undefined as never, served: 0 };
    /** Serve the folder on `port`, after the last serve stopped: a restart that keeps the folder's store. */
    const serve = async (port: number) => {
      if (state.lab !== undefined) {
        stopProcessGroup(state.lab.child);
        for (let waited = 0; state.lab.child.exitCode === null && waited < 20_000; waited += 250) await new Promise((done) => setTimeout(done, 250));
      }
      state.served += 1;
      state.lab = await serveWorkstationFolder({ workdir, env, port, log: join(dir, `server-${state.served}.log`) });
      if (state.lab.exited !== undefined) throw new Error(`setup: Workstation exited (${state.lab.exited}); log tail:\n${state.lab.log().slice(-2000)}`);
    };
    const port = 46_000 + randomInt(0, 4_000);
    await serve(port);
    defer(() => stopProcessGroup(state.lab.child));
    const browser = await launchChromium();
    defer(() => browser.close());

    const client = () => createClient({ userId: USER, baseUrl: state.lab.origin });
    const act = async (action: string, input: object) => {
      const done = await (await client().flow("artifacts").send(action, input, { sessionId: `goal-${Math.random()}` })).result({ pollMs: 100 });
      if (done.status !== "completed") throw new Error(`setup: ${action}: ${done.error?.message}`);
      return done.output as { ok: boolean; id?: string; version?: number; said?: string };
    };
    const kept = async (title: string, file: string) => {
      const made = await act("save", { title, kind: "app", content: fixture(file), note: "", by: "" });
      if (!made.ok) throw new Error(`setup: keeping ${title}: ${made.said}`);
      return made.id!;
    };
    const ids = { tracker: await kept("Release tracker", "tracker.html"), notes: await kept("Reading list", "notes.html"), counter: await kept("Tally", "counter.html") };
    return { dir, state, serve, port, browser, act, ids };
  })
  .leg("a", "what an app saved is drawn again: after a reload with no wait, a restart, and a fresh browser at a new address", async ({ state, serve, port, browser, act, ids, check, equal, evidence, until, dir, say }) => {
    const open = async (page: Page, id: string) => {
      await page.goto(`${state.lab.origin}/?worker=teammates.chief-of-staff&page=artifacts&item=${id}`);
    };
    const boxOf = (page: Page) => page.frameLocator(".af-app iframe").frameLocator("iframe");
    /** What the app draws in its box, once the box is there: the entries, or the tally. */
    const entries = async (page: Page): Promise<string[]> => {
      const box = boxOf(page);
      await box.locator("#list, #tally").first().waitFor({ timeout: 45_000 }).catch(() => undefined);
      return box.locator("[data-entry]").allInnerTexts().catch(() => []);
    };
    const log = async (page: Page, text: string) => {
      const box = boxOf(page);
      await box.locator("#text").fill(text);
      await box.locator("#log").click();
    };
    /**
     * A reload with no wait for the app to be quiet, and no wait for the server: two frames after the press, which is all a person's hand is quicker than.
     * The box tells the page of a change by a message, and a page torn down in the few milliseconds before the message is heard is not promised.
     */
    const reloadAtOnce = async (on: Page) => {
      await on.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await on.reload();
    };
    const shown = async (page: Page, expected: string[]) => until(() => entries(page), (now) => JSON.stringify(now) === JSON.stringify(expected), { ms: 15_000, every: 500 });

    const first = `${WORD} freeze moved to Friday`;
    let context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    let page = await context.newPage();
    await open(page, ids.tracker);
    await entries(page);
    await log(page, first);
    // The reload comes straight after the press: the app gets no time to be quiet.
    await reloadAtOnce(page);
    equal("reload", await shown(page, [first]), [first], "the entry the app's button saved, drawn after a reload with no wait");

    // Workstation stops and starts again on the same folder and the same address.
    await serve(port);
    await page.reload();
    equal("restart", await shown(page, [first]), [first], "the entry, drawn after Workstation restarted on its folder");

    // Another address, and a browser that has never seen it: what the desktop app is on its next launch.
    await context.close();
    await serve(port + 1 + randomInt(0, 2_000));
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await context.newPage();
    await open(page, ids.tracker);
    equal("fresh", await shown(page, [first]), [first], `the entry, drawn in a fresh browser at ${state.lab.origin}`);

    // More than one entry, a removed one, and a long one: each comes back as it was written.
    const second = `${WORD} docs ship Monday`;
    const long = `${WORD} ${"x".repeat(LONG)}`;
    await log(page, second);
    await log(page, long);
    await boxOf(page).locator(".remove").first().click();
    // The person pauses here. A browser lets a closing page's request finish only up to 64 KB, and this app keeps all its entries under one key, so a value this size leaving with the page is not promised. The reload that follows a press at once is `a:reload` and the tally in `a:apart`.
    await page.waitForTimeout(2_000);
    await page.reload();
    const many = await until(() => entries(page), (now) => now.length === 2, { ms: 15_000, every: 500 });
    check("many", many.length === 2 && many[0] === second && many[1] === long, `after a removal and a reload: ${many.length} entries; first ${JSON.stringify(many[0]?.slice(0, 40))}, second ${many[1]?.length} characters (wanted ${long.length})`);

    // Another app under the same key name keeps its own, and neither sees the other's.
    const note = `${WORD} read the changelog`;
    await open(page, ids.notes);
    const notesAtStart = await entries(page);
    await log(page, note);
    await reloadAtOnce(page);
    const notesNow = await shown(page, [note]);
    await open(page, ids.counter);
    const tally = boxOf(page).locator("[data-tally]");
    await tally.waitFor({ timeout: 45_000 }).catch(() => undefined);
    for (let n = 0; n < 3; n++) await boxOf(page).locator("#count").click();
    await reloadAtOnce(page);
    await boxOf(page).locator("[data-tally]").waitFor({ timeout: 45_000 }).catch(() => undefined);
    const counted = await until(() => boxOf(page).locator("[data-tally]").innerText().catch(() => ""), (text) => text === "3", { ms: 15_000, every: 500 });
    await open(page, ids.tracker);
    const trackerAfter = await entries(page);
    check(
      "apart",
      notesAtStart.length === 0 && JSON.stringify(notesNow) === JSON.stringify([note]) && counted === "3" && trackerAfter.length === 2 && trackerAfter[0] === second,
      `reading list started with ${notesAtStart.length} entries and then drew ${JSON.stringify(notesNow)}; tally drew ${JSON.stringify(counted)} (wanted "3"); the tracker still draws ${trackerAfter.length} entries (${JSON.stringify(trackerAfter.map((text) => text.slice(0, 24) + "…" + text.length))})`,
    );

    // A newer version of the app opens onto the same entries.
    const saved = await act("save", { artifact: ids.tracker, title: "", kind: "app", content: fixture("tracker.html").replace("<h1>Release tracker</h1>", "<h1>Release tracker</h1><p>with a column</p>"), note: "A column", by: "" });
    await page.reload();
    await boxOf(page).locator("#list").waitFor({ timeout: 45_000 }).catch(() => undefined);
    const newer = await until(() => entries(page), (now) => now.length === 2, { ms: 15_000, every: 500 });
    const sawColumn = (await boxOf(page).locator("p").allInnerTexts().catch((): string[] => [])).includes("with a column");
    check("version", saved.ok && saved.version === 2 && sawColumn && newer.length === 2 && newer[0] === second && newer[1] === long, `version ${saved.version} drawn ${sawColumn ? "with" : "without"} its column; ${newer.length} entries, first ${JSON.stringify(newer[0]?.slice(0, 40))}`);

    await page.screenshot({ path: join(dir, "tracker.png") });
    say(`screenshot ${join(dir, "tracker.png")}`);
    evidence(`entries ${JSON.stringify(first.slice(0, 30))}… survived a reload with no wait, a restart, and a fresh browser at ${state.lab.origin}; the second entry, the ${LONG.toLocaleString("en")}-character one and a removal came back as written; two other apps stayed apart; version 2 opened onto them`);
  })
  .run();
