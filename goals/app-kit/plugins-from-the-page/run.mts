/**
 * Goal check: on a trusted folder, the operator installs a plugin from a pack file, exports one, and
 * turns one off, on or away from Workstation's Plugins screen. Only the tree they saw is enabled, a
 * change runs after the restart they approve, and a restart that fails comes back on the last good
 * start's plugins. See goal.md.
 *
 * Model-free. The real `flow-state start` (its restart parent, start secret and supervised restart)
 * over a scratch git repository trusted with `flow-state init --trust`, under a scratch home, serving
 * the package's pages built from this checkout. Headless Chromium drives the Settings screen's
 * Plugins section from the address `start` prints. The page's user is read from what the page is
 * served. Signals read the served app (its roster, a plugin's flow, the settings view the page
 * draws) and the files on disk, never an action's answer. `plugins/` is never seeded by hand.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/plugins-from-the-page/run.mts
 * Controls: GOAL_CONTROL=ignore-hash | restore-from-disk | no-start-secret (see goal.md)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { createClient, viewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { treeHash } from "@flow-state-dev/engine/folder";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { freePort, intentFreeEnv, repoPath, type Host } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const PACKAGE = repoPath("packages", "workstation");
const BIN = join(PACKAGE, "bin", "flow-state.mjs");
const TSX = repoPath("packages", "fsdev", "node_modules", ".bin", "tsx");
const GOOD = "desk-notes";
/** The good plugin's worker, as the roster lists it. */
const GOOD_WORKER = "note-taker";
/** Each failing plugin, applied alone; the cheap ones first, the two the readiness timeout ends last. */
const FAILING = ["rewrites-records", "writes-setup", "throws-at-import", "exits", "never-ready", "hangs"] as const;
/** The failing plugins that rewrite a file the put-back must not take back from. */
const REWRITING = new Set(["rewrites-records", "writes-setup", "never-ready"]);
/** The one failing plugin applied in the same batch as removing the good one. */
const BATCHED = "throws-at-import";

/** A server `flow-state start` runs, with the address it printed and how many servers it has started. */
interface Served {
  host: Host;
  origin: string;
  /** The address `start` opens: the start secret is its parameter. */
  address: string;
  /** The origin of that address, where the page keeps the secret for its session (`localhost` or `127.0.0.1`, as printed). */
  page: string;
  /** How many servers this `start` has brought up so far: each prints its banner once. */
  starts(): number;
}

/** What the legs share. */
interface Shared {
  home: string;
  workdir: string;
  folder: string;
  packs: Record<string, string>;
  env: Record<string, string>;
  browser: Browser;
  page: Page;
  served: Served;
  /** The page's user, read from what the page is served. */
  user: string;
  /** Downloads and the second folder. */
  scratchDir: string;
  /** The hash the page showed for the good plugin when it was installed. */
  goodHash: { value: string };
}

/** A pack file of each fixture plugin, through the exported `packPlugin`, in a process that serves nothing. */
function pack(dir: string, out: string, env: Record<string, string>): string {
  const ran = spawnSync(TSX, [join(FIXTURE, "driver.mts"), "pack", dir, out], { cwd: FIXTURE, env, encoding: "utf8", timeout: 120_000 });
  const line = JSON.parse((ran.stdout ?? "").trim().split("\n").at(-1) ?? "{}") as { ok?: boolean; result?: { file: string }; error?: string };
  if (line.ok !== true) throw new Error(`setup: pack ${dir}: ${line.error ?? ran.stderr}`);
  return line.result!.file;
}

/** The allow file, as it is on disk now. */
function trustRecord(home: string): Record<string, { trusted?: boolean; plugins?: Record<string, { hash: string; source?: string }> }> {
  const file = join(home, ".flow-state", "trust.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

/** The folder scope's enables, read from the allow file under its key: the folder's real path, then `.flow-state`. */
function folderEnables(home: string, workdir: string): Record<string, { hash: string; source?: string }> {
  return trustRecord(home)[join(realpathSync(workdir), ".flow-state")]?.plugins ?? {};
}

/** The plugin folders installed in the folder scope. */
const installed = (workdir: string) => (existsSync(join(workdir, ".flow-state", "plugins")) ? readdirSync(join(workdir, ".flow-state", "plugins")).sort() : []);

/** A file's text, or `null` when it isn't there. */
const text = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : null);

/** The roster's ids, as the page's user reads them from the served app. */
async function roster(origin: string, user: string): Promise<string[]> {
  return (await createWorkforceClient(createClient({ userId: user, baseUrl: origin })).roster()).map((entry) => entry.id).sort();
}

/** The good plugin's flow's answer from the served app, or the reason it gave none. */
async function goodAnswer(origin: string, user: string): Promise<unknown> {
  try {
    const me = createClient({ userId: user, baseUrl: origin });
    const sessionId = oneOffSessionId();
    const sent = await me.flow(GOOD).send("ask", {}, { sessionId });
    const ended = (await sent.wait()) as { id?: string };
    const requests = await me.sessions.requests(sessionId, { limit: 10, includeResultOutput: true });
    return requests.find((request) => request.id === ended.id)?.result?.output;
  } catch (error) {
    return `no answer: ${(error as Error).message}`;
  }
}

/** The settings view the page draws, as the page's user reads it. */
async function settingsView(origin: string, user: string): Promise<{ lastFailure: { at: string; message: string } | null; plugins: { name: string; state: string }[] } | undefined> {
  try {
    return (await createClient({ userId: user, baseUrl: origin }).view(viewRef("app-admin", "settings"), {})).value as never;
  } catch {
    return undefined;
  }
}

/** Whether the served app answers at all. */
const answers = (origin: string) => fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false);

/** `flow-state start` over `workdir` on a free port, once it answers. */
async function start(ctx: { host: (o: import("../../lib/server.mts").StartHostOptions) => Promise<Host> }, workdir: string, env: Record<string, string>): Promise<Served> {
  const port = await freePort();
  const host = await ctx.host({ name: `flow-state start ${workdir}`, command: process.execPath, args: [BIN, "start", workdir, "--port", String(port), "--no-open"], cwd: workdir, env, port, ready: "/api/flows", readyLog: /fsd-start-secret=/ });
  const address = /App:\s+(\S*fsd-start-secret=\S+)/.exec(host.log())?.[1];
  if (address === undefined) throw new Error(`setup: flow-state start printed no address with a start secret:\n${host.log().slice(-1500)}`);
  return { host, origin: host.origin, address, page: new URL(address).origin, starts: () => host.log().split("\n").filter((line) => /^\s*API:/.test(line)).length };
}

/**
 * Wait until the restart an approval asked for has brought a new server up after `before` starts,
 * and it answers; with `failure`, until the settings view shows a failed start other than that one.
 */
async function restarted(served: Served, user: string, before: number, until: <T>(p: () => T | Promise<T>, d: (v: T) => boolean, o?: { ms?: number; every?: number }) => Promise<T>, failure?: { after: string | undefined }): Promise<boolean> {
  const up = await until(
    async () => served.starts() > before && (await answers(served.origin)),
    (ok) => ok,
    { ms: 330_000, every: 1_000 },
  );
  if (!up || failure === undefined) return up;
  const view = await until(() => settingsView(served.origin, user), (v) => v?.lastFailure != null && v.lastFailure.at !== failure.after, { ms: 30_000, every: 500 });
  return view?.lastFailure != null && view.lastFailure.at !== failure.after;
}

/**
 * Go to `address`, again when the page's own navigation interrupts it: after an approved restart
 * the page reloads itself onto the new server, and the page writes the worker it opened into the address.
 */
async function settledGoto(page: Page, address: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      await page.goto(address);
      return;
    } catch (error) {
      if (tries >= 3 || !/interrupted by another navigation/.test((error as Error).message)) throw error;
      await page.waitForLoadState("load").catch(() => undefined);
    }
  }
}

/** Open the Settings screen and wait for its Plugins section to have read the list. */
async function openPlugins(page: Page, origin: string): Promise<void> {
  await settledGoto(page, `${origin}/?screen=settings`);
  await page.locator("[data-plugin-manager]").waitFor({ timeout: 60_000 });
  // The list lands with the settings view's first read.
  await page.locator("[data-plugin-install], [data-plugin-manager] [role=status]").first().waitFor({ timeout: 60_000 });
}

/** Pick `file` in the Plugins section's pack field, and wait for its install in the approval. */
async function uploadPack(page: Page, file: string): Promise<{ hash: string; text: string }> {
  await page.locator('[data-plugin-install] input[type="file"]').setInputFiles(file);
  const install = page.locator('[data-plugin-approval] [data-change-kind="install"]');
  const problem = page.locator("[data-plugin-problem], [data-approval-problem]");
  await install.or(problem).first().waitFor({ timeout: 30_000 });
  if ((await install.count()) === 0) throw new Error(`setup: the page refused the pack ${file}: ${await problem.first().innerText()}`);
  return { hash: (await install.locator("[data-hash]").getAttribute("data-hash")) ?? "", text: await install.innerText() };
}

/** Click `label` on plugin `name`'s row. */
const onRow = (page: Page, name: string, label: string) => page.locator(`[data-plugin-row="${name}"]`).getByRole("button", { name: label, exact: true }).click({ timeout: 15_000 });

/** Approve the batch the approval shows: the page makes its changes, then asks for the restart. */
const approve = (page: Page) => page.locator("[data-plugin-approval]").getByRole("button", { name: "Approve and restart" }).click({ timeout: 15_000 });

/** What the page draws for the last failed start, read after the restart. */
async function failureDrawn(page: Page, origin: string): Promise<string> {
  await settledGoto(page, `${origin}/?screen=settings`);
  const drawn = await page.locator("[data-last-failure]").waitFor({ timeout: 60_000 }).then(
    () => page.locator("[data-last-failure]").innerText(),
    () => "",
  );
  return drawn;
}

await goal("app-kit › plugins from the page", { model: "n/a", issue: "FIX-3227" })
  // Apply takes the staged tree whatever it hashes to now: a tree changed after its preview is enabled.
  .control("ignore-hash", {
    patches: [{ module: "packages/app/src/host/plugins/add.ts", from: "if \\(from === undefined && hash !== \\(source as StagedPlugin\\)\\.hash\\) \\{", to: "if (false) {" }],
    mustFail: ["b:changed"],
    legs: ["a", "b"],
  })
  // The put-back reads the allow file and the settings files as the failing child left them.
  .control("restore-from-disk", {
    patches: [
      {
        module: "packages/app/src/host/server/put-back.ts",
        from: "const off = await putBackEnables\\(",
        to: "allowFile = await copyAllowFile(); settings = { copies: files.map((file) => ({ file, text: readSettingsText(file.folder) })), at: new Date().toISOString() }; const off = await putBackEnables(",
      },
    ],
    mustFail: ["e:rollback"],
    legs: ["e"],
  })
  // The guarded flow takes a change without the start secret.
  .control("no-start-secret", {
    patches: [{ module: "packages/app/src/admin/flow.ts", from: "if \\(needsStartSecret\\(context\\)\\) \\{", to: "if (false) {" }],
    mustFail: ["f:refused"],
    legs: ["f"],
  })
  .setup(async (ctx): Promise<Shared> => {
    const { scratch, say, defer } = ctx;
    const home = join(scratch, "home");
    const workdir = join(scratch, "work");
    mkdirSync(join(home, ".flow-state"), { recursive: true });
    mkdirSync(workdir, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
    const base = intentFreeEnv(process.env, { HOME: home, NO_COLOR: "1", GOAL_CONTROL: "" });
    for (const name of Object.keys(base)) if (/^WORKSTATION_/.test(name)) delete base[name];
    const init = spawnSync(process.execPath, [BIN, "init", workdir, "--trust"], { env: base, encoding: "utf8", timeout: 120_000 });
    if (init.status !== 0) throw new Error(`setup: flow-state init --trust exited ${init.status}: ${`${init.stdout}${init.stderr}`.slice(-800)}`);
    // The pages `start` serves, built from this checkout.
    say("building Workstation's pages");
    const built = spawnSync(join(PACKAGE, "node_modules", ".bin", "vite"), ["build", "--logLevel", "error"], { cwd: PACKAGE, encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } });
    if (built.status !== 0) throw new Error(`setup: vite build failed: ${(built.stderr || built.stdout).slice(-1500)}`);
    say("packing the fixture plugins");
    const out = join(scratch, "packs");
    const packs: Record<string, string> = { [GOOD]: pack(join(FIXTURE, GOOD), out, base) };
    for (const name of FAILING) packs[name] = pack(join(FIXTURE, "failing", name), out, base);
    // Only where it is served does a failing plugin misbehave: the working root names it.
    const env = { ...base, GOAL_PLUGINS_WORKDIR: workdir };
    const served = await start(ctx, workdir, env);
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })).newPage();
    // The address `start` printed: the page keeps its secret for the session and takes it off the address.
    await page.goto(served.address);
    await page.waitForFunction(() => (window as unknown as { __FSD_DEVTOOL_CONFIG__?: { userId?: string } }).__FSD_DEVTOOL_CONFIG__?.userId !== undefined, undefined, { timeout: 30_000 });
    const user = await page.evaluate(() => (window as unknown as { __FSD_DEVTOOL_CONFIG__: { userId: string } }).__FSD_DEVTOOL_CONFIG__.userId);
    say(`the page is served for user ${JSON.stringify(user)} at ${served.page}`);
    return { home, workdir, folder: join(workdir, ".flow-state"), packs, env, browser, page, served, user, scratchDir: scratch, goodHash: { value: "" } };
  })
  .leg("a", "a pack picked on the page is staged, shown and enabled only on Apply; after the approved restart its fill and kit are served", async ({ page, served, user, workdir, home, packs, goodHash, check, evidence, until }) => {
    await openPlugins(page, served.page);
    const shown = await uploadPack(page, packs[GOOD]!);
    const before = { installed: installed(workdir), enables: Object.keys(folderEnables(home, workdir)) };
    check("install", before.installed.length === 0 && before.enables.length === 0, `something was installed or enabled before Apply: plugins/ ${JSON.stringify(before.installed)}, enables ${JSON.stringify(before.enables)}`);
    check("install", /every|added/.test(shown.text) && shown.text.includes("package.json"), `the approval doesn't list the tree's files: ${JSON.stringify(shown.text)}`);
    const starts = served.starts();
    await approve(page);
    if (!check("install", await restarted(served, user, starts, until), `no new server answered after the approved restart: ${served.host.log().slice(-1500)}`)) return;
    const ids = await until(() => roster(served.origin, user).catch(() => [] as string[]), (list) => list.includes(GOOD_WORKER), { ms: 30_000, every: 1_000 });
    const answer = await goodAnswer(served.origin, user);
    const enabled = folderEnables(home, workdir)[GOOD];
    check("install", ids.includes(GOOD_WORKER), `the plugin's worker isn't on the served roster: ${ids.join(", ")}`);
    check("install", JSON.stringify(answer).includes("desk notes are served"), `the plugin's flow didn't answer: ${JSON.stringify(answer)}`);
    check("install", enabled?.hash === shown.hash && shown.hash !== "", `the enabled hash ${enabled?.hash} isn't the hash the page showed, ${shown.hash}`);
    check("install", enabled?.source === `${GOOD}-1.0.0.fsd-plugin`, `the enable records its source as ${JSON.stringify(enabled?.source)}`);
    goodHash.value = shown.hash;
    evidence(`before Apply plugins/ empty and no enable; the page showed ${shown.hash}; after the restart the roster lists ${GOOD_WORKER}, the kit answers ${JSON.stringify(answer)}, enabled at ${enabled?.hash} from ${enabled?.source}`);
  })
  .leg("b", "a staged tree changed after its preview is refused on Apply, and nothing it holds is enabled", async ({ page, served, user, workdir, home, packs, goodHash, check, evidence, until }) => {
    await openPlugins(page, served.page);
    await uploadPack(page, packs[GOOD]!);
    const worker = join("workforce", "org", "workers", GOOD_WORKER, "WORKER.md");
    const staged = join(workdir, ".flow-state", "data", ".plugin-stage", "tree", worker);
    if (!check("changed", existsSync(staged), `nothing staged at ${staged}`)) return;
    writeFileSync(staged, `${readFileSync(staged, "utf8")}\nChanged after the preview.\n`);
    const starts = served.starts();
    await approve(page);
    const problem = page.locator("[data-approval-problem], [data-plugin-problem]");
    const refused = await problem.first().waitFor({ timeout: 20_000 }).then(() => problem.first().innerText(), () => "");
    // Under a control that takes the changed tree, the page restarts: let it finish before reading.
    if (served.starts() > starts || refused === "") await restarted(served, user, starts, until);
    const installedText = text(join(workdir, ".flow-state", "plugins", GOOD, worker)) ?? "";
    const enabled = folderEnables(home, workdir)[GOOD]?.hash;
    check("changed", refused.includes("changed since its preview"), `the page didn't say Apply was refused: ${JSON.stringify(refused)}`);
    check("changed", !installedText.includes("Changed after the preview"), "the tree changed after its preview is installed");
    check("changed", enabled === goodHash.value || goodHash.value === "", `the enable moved from ${goodHash.value} to ${enabled}`);
    check("changed", served.starts() === starts, "a restart ran for a refused Apply");
    evidence(`Apply refused: ${JSON.stringify(refused.slice(0, 160))}; enable still ${enabled}`);
    if (refused !== "") await page.locator("[data-plugin-approval]").getByRole("button", { name: "Discard" }).click().catch(() => undefined);
  })
  .leg("c", "Export downloads the enabled tree; added in a second folder it enables the same hash, and the first is unchanged", async ({ page, served, workdir, home, scratchDir, env, goodHash, check, evidence }) => {
    await openPlugins(page, served.page);
    const tree = join(workdir, ".flow-state", "plugins", GOOD);
    const before = { tree: await treeHash(tree), enable: folderEnables(home, workdir)[GOOD]?.hash };
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), onRow(page, GOOD, "Export")]);
    const saved = join(scratchDir, "downloads", download.suggestedFilename());
    mkdirSync(join(scratchDir, "downloads"), { recursive: true });
    await download.saveAs(saved);
    // A second person's folder, trusted by its own `init`, under a home of its own.
    const second = join(scratchDir, "second");
    const secondHome = join(scratchDir, "second-home");
    mkdirSync(second, { recursive: true });
    mkdirSync(secondHome, { recursive: true });
    execFileSync("git", ["init", "-q", second]);
    const secondEnv = { ...env, HOME: secondHome, GOAL_PLUGINS_WORKDIR: "" };
    delete (secondEnv as Record<string, string | undefined>).GOAL_PLUGINS_WORKDIR;
    const init = spawnSync(process.execPath, [BIN, "init", second, "--trust"], { env: secondEnv, encoding: "utf8", timeout: 120_000 });
    if (!check("export", init.status === 0, `the second folder's init failed: ${init.stderr}`)) return;
    const added = spawnSync(TSX, [join(FIXTURE, "driver.mts"), "add", saved, second], { cwd: FIXTURE, env: secondEnv, encoding: "utf8", timeout: 120_000 });
    const line = JSON.parse((added.stdout ?? "").trim().split("\n").at(-1) ?? "{}") as { ok?: boolean; error?: string };
    const secondEnable = folderEnables(secondHome, second)[GOOD]?.hash;
    const after = { tree: await treeHash(tree), enable: folderEnables(home, workdir)[GOOD]?.hash };
    check("export", download.suggestedFilename() === `${GOOD}-1.0.0.fsd-plugin`, `the download is named ${download.suggestedFilename()}`);
    check("export", line.ok === true, `adding the download in a second folder failed: ${line.error}`);
    check("export", secondEnable !== undefined && secondEnable === before.enable, `the second folder enabled ${secondEnable}, not the first's ${before.enable}`);
    check("export", after.tree === before.tree && after.enable === before.enable && before.tree === goodHash.value, `the first folder's tree or enable changed: before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
    evidence(`downloaded ${download.suggestedFilename()}; the second folder enabled ${secondEnable}; the first's tree hash and enable stayed ${after.tree}`);
  })
  .leg("d", "off, on and remove each show in the served app after the restart they are approved with", async ({ page, served, user, workdir, home, goodHash, check, evidence, until }) => {
    const step = async (label: string, kind: string, want: { worker: boolean; enabled: boolean; files: boolean }) => {
      await openPlugins(page, served.page);
      await onRow(page, GOOD, label);
      await page.locator(`[data-plugin-approval] [data-change-kind="${kind}"]`).waitFor({ timeout: 30_000 });
      // Nothing changes on the click: only the approval makes it.
      check("manage", (folderEnables(home, workdir)[GOOD] !== undefined) === !want.enabled, `${label} changed the enable before it was approved`);
      const starts = served.starts();
      await approve(page);
      if (!check("manage", await restarted(served, user, starts, until), `no new server after ${label}: ${served.host.log().slice(-1200)}`)) return false;
      const ids = await until(() => roster(served.origin, user).catch(() => [] as string[]), (list) => list.includes(GOOD_WORKER) === want.worker, { ms: 30_000, every: 1_000 });
      const enable = folderEnables(home, workdir)[GOOD];
      const files = existsSync(join(workdir, ".flow-state", "plugins", GOOD));
      await openPlugins(page, served.page);
      const row = page.locator(`[data-plugin-row="${GOOD}"]`);
      const rowState = (await row.count()) === 0 ? "none" : await row.getAttribute("data-state");
      const drawnAs = want.files ? (want.enabled ? "ready" : "refused") : "none";
      check("manage", ids.includes(GOOD_WORKER) === want.worker, `after ${label} the roster ${want.worker ? "lacks" : "still lists"} ${GOOD_WORKER}: ${ids.join(", ")}`);
      check("manage", (enable !== undefined) === want.enabled && (!want.enabled || enable!.hash === goodHash.value), `after ${label} the enable is ${JSON.stringify(enable)}`);
      check("manage", files === want.files, `after ${label} plugins/${GOOD} ${files ? "is still there" : "is gone"}`);
      check("manage", rowState === drawnAs, `after ${label} the page draws the plugin as ${rowState}, not ${drawnAs}`);
      evidence(`${label}: roster ${want.worker ? "lists" : "lacks"} ${GOOD_WORKER}, enable ${enable?.hash ?? "none"}, files ${files}, drawn ${rowState}`);
      return true;
    };
    if (!(await step("Turn off", "off", { worker: false, enabled: false, files: true }))) return;
    if (!(await step("Turn on", "on", { worker: true, enabled: true, files: true }))) return;
    await step("Remove", "remove", { worker: false, enabled: false, files: false });
  })
  .leg("e", "six plugins that break the start, each applied alone: the app comes back on the last good start, undoing only the failing child's writes", async ({ page, served, user, workdir, home, packs, check, evidence, until, say }) => {
    const userSettings = join(home, ".flow-state", "settings.json");
    const folderSettings = join(workdir, ".flow-state", "settings.json");
    // The good plugin, installed through the page, so the batch case has one to remove.
    await openPlugins(page, served.page);
    if ((await page.locator(`[data-plugin-row="${GOOD}"]`).count()) === 0) {
      await uploadPack(page, packs[GOOD]!);
      const starts = served.starts();
      await approve(page);
      if (!check("rollback", await restarted(served, user, starts, until), `setup: the good plugin's restart didn't come back: ${served.host.log().slice(-1200)}`)) return;
    }
    for (const name of FAILING) {
      say(`applying ${name}${name === BATCHED ? `, in a batch that removes ${GOOD}` : ""}`);
      await openPlugins(page, served.page);
      let saved: string | undefined;
      if (name === "writes-setup") {
        // A setting saved after the last ready: the put-back must keep it.
        saved = `Desk ${Date.now()}`;
        await page.getByLabel("Team name").fill(saved);
        await page.getByRole("form", { name: "Team" }).getByRole("button", { name: "Save" }).click();
        await until(() => text(folderSettings) ?? "", (t) => t.includes(saved!), { ms: 15_000 });
        await openPlugins(page, served.page);
      }
      if (name === BATCHED) await onRow(page, GOOD, "Remove");
      await uploadPack(page, packs[name]!);
      const snapshot = { user: text(userSettings), folder: text(folderSettings) };
      const lastAt = (await settingsView(served.origin, user))?.lastFailure?.at;
      const starts = served.starts();
      await approve(page);
      const back = await restarted(served, user, starts, until, { after: lastAt });
      if (!check("rollback", back, `${name}: the app didn't come back on the last good start: ${served.host.log().slice(-1500)}`)) {
        if (!(await answers(served.origin))) return;
        continue;
      }
      const record = trustRecord(home);
      const enables = folderEnables(home, workdir);
      const now = { user: text(userSettings), folder: text(folderSettings) };
      const drawn = await failureDrawn(page, served.page);
      check("rollback", enables[name] === undefined, `${name}: the allow file still enables it: ${JSON.stringify(enables[name])}`);
      check("rollback", record[`/goal-planted/${name}/.flow-state`] === undefined, `${name}: the folder it planted in the allow file is still trusted`);
      check("rollback", now.user === snapshot.user && now.folder === snapshot.folder, `${name}: the settings files aren't as they were before the new child: ${JSON.stringify({ snapshot, now })}`);
      check("rollback", drawn.includes("The last start failed") && drawn.includes(`Turned off plugin ${name} (folder)`), `${name}: the page doesn't draw the failed start and the plugin it turned off: ${JSON.stringify(drawn)}`);
      if (name === "writes-setup") {
        check("rollback", (now.folder ?? "").includes(saved!), `the setting saved after the last ready is gone: ${now.folder}`);
        check("rollback", !(now.user ?? "").includes("goal-plugins-from-the-page-setup-ran"), `the plugin's setup command survived in ${userSettings}`);
        check("rollback", drawn.includes(`Put back workstation.setup in ${userSettings}`), `the page doesn't name the settings file it restored: ${JSON.stringify(drawn)}`);
      }
      if (name === BATCHED) {
        check("rollback", drawn.includes(`Plugin ${GOOD} (folder) was removed, not restored`), `the page doesn't list ${GOOD} as removed, not restored: ${JSON.stringify(drawn)}`);
      }
      if (REWRITING.has(name)) evidence(`${name}: no enable, no planted folder, settings as before the new child`);
      else evidence(`${name}: back, no enable`);
      evidence(`${name}: the page drew ${JSON.stringify(drawn.replace(/\s+/g, " ").slice(0, 400))}`);
    }
  })
  .leg("f", "a request without the start secret, a second principal, a cross-site one, and git where the field is hidden are refused; no file changes", async ({ served, user, workdir, home, packs, scratchDir, env, browser, check, evidence, host }) => {
    const watched = () => JSON.stringify({ trust: text(join(home, ".flow-state", "trust.json")), settings: text(join(workdir, ".flow-state", "settings.json")), plugins: installed(workdir), staged: existsSync(join(workdir, ".flow-state", "data", ".plugin-stage")) });
    const before = watched();
    const secret = readFileSync(join(workdir, ".flow-state", "data", "workstation", "start-secret"), "utf8").trim();
    const target = installed(workdir)[0] ?? "rewrites-records";
    const act = (action: string, input: unknown, headers: Record<string, string>, userId = user) => {
      const sessionId = oneOffSessionId();
      return fetch(`${served.origin}/api/flows/app-admin-guarded/${sessionId}/actions/${action}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ input, userId, sessionId }) });
    };
    const upload = (headers: Record<string, string>) =>
      fetch(`${served.origin}/api/flows/app-admin-plugin-upload?name=p.fsd-plugin`, { method: "POST", headers: { "content-type": "application/octet-stream", ...headers }, body: readFileSync(packs[GOOD]!) });
    const exported = (headers: Record<string, string>) => fetch(`${served.origin}/api/flows/app-admin-plugin-export?scope=folder&name=${target}`, { headers });
    const answered: Record<string, number> = {};
    answered["no secret: remove"] = (await act("removePlugin", { scope: "folder", name: target }, {})).status;
    answered["no secret: upload"] = (await upload({})).status;
    answered["no secret: export"] = (await exported({})).status;
    answered["second principal: remove"] = (await act("removePlugin", { scope: "folder", name: target }, {}, "someone-else")).status;
    const crossSite = { "x-fsd-start-secret": secret, origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" };
    answered["cross-site: remove"] = (await act("removePlugin", { scope: "folder", name: target }, crossSite)).status;
    answered["cross-site: upload"] = (await upload(crossSite)).status;
    answered["cross-site: export"] = (await exported(crossSite)).status;
    for (const [what, status] of Object.entries(answered)) check("refused", status >= 400, `${what} answered ${status}`);
    check("refused", watched() === before, `a refused request changed a file: before ${before}, after ${watched()}`);

    // A server whose git field is hidden: the same command behind a trusted proxy is no longer this machine's own.
    const hidden = join(scratchDir, "hidden");
    mkdirSync(hidden, { recursive: true });
    execFileSync("git", ["init", "-q", hidden]);
    const init = spawnSync(process.execPath, [BIN, "init", hidden, "--trust"], { env, encoding: "utf8", timeout: 120_000 });
    if (!check("refused", init.status === 0, `the hidden-git folder's init failed: ${init.stderr}`)) return;
    const proxied = await start({ host }, hidden, { ...env, GOAL_PLUGINS_WORKDIR: hidden, WORKSTATION_TRUST_PROXY: "1" });
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${proxied.address}&screen=settings`);
    await page.locator("[data-plugin-install]").waitFor({ timeout: 60_000 });
    const gitField = await page.locator('[data-plugin-install] input[name="git"]').count();
    const hiddenSecret = readFileSync(join(hidden, ".flow-state", "data", "workstation", "start-secret"), "utf8").trim();
    const hiddenBefore = existsSync(join(hidden, ".flow-state", "data", ".plugin-stage"));
    const sessionId = oneOffSessionId();
    const staged = await fetch(`${proxied.origin}/api/flows/app-admin-guarded/${sessionId}/actions/stagePlugin`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-fsd-start-secret": hiddenSecret },
      body: JSON.stringify({ input: { git: "https://example.invalid/plugin.git" }, userId: user, sessionId }),
    });
    const body = (await staged.json().catch(() => ({}))) as { request?: { id?: string } };
    let outcome = `HTTP ${staged.status}`;
    if (staged.ok && body.request?.id !== undefined) {
      for (let i = 0; i < 50; i++) {
        const status = (await (await fetch(`${proxied.origin}/api/flows/app-admin-guarded/requests/${body.request.id}/status?userId=${encodeURIComponent(user)}`, { headers: { "x-fsd-start-secret": hiddenSecret } })).json()) as { status?: string; error?: { message?: string } };
        if (status.status === "failed" || status.status === "completed") {
          outcome = `${status.status}: ${status.error?.message ?? JSON.stringify(status.error ?? status).slice(0, 200)}`;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    check("refused", gitField === 0, "the page draws a git field on a server behind a trusted proxy");
    // Refused means the request ended failed: a stage still running, or a status that didn't read, proves nothing.
    check("refused", outcome.startsWith("failed"), `staging a git address there ${outcome}`);
    check("refused", !hiddenBefore && !existsSync(join(hidden, ".flow-state", "data", ".plugin-stage")), "a refused git stage left a staging folder");
    proxied.host.stop();
    evidence(`refused: ${Object.entries(answered).map(([k, v]) => `${k} ${v}`).join(", ")}; files unchanged; behind a trusted proxy no git field is drawn and the stage ${outcome.slice(0, 160)}`);
  })
  .run();
