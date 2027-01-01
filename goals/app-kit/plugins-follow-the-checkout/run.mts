/**
 * Goal check: someone running Workstation from a checkout installs plugins from its `plugins/` folder on
 * the page, pulls, and starts Workstation again: each plugin's own page then draws the new version's
 * words, except a copy Plugin Builder changed, one whose updates were turned off and one whose new
 * version asks for a key. An update whose code throws turns only that plugin off. See goal.md.
 *
 * Model-free. The app kit's real `start` (`start.mjs`, `host.mts`) over a scratch folder trusted with
 * `init --trust`, a scratch clone as the checkout, and headless Chromium. What grades a version is the
 * words the running plugin's page draws, never the record, the list or the version shown.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/plugins-follow-the-checkout/run.mts
 * Controls: GOAL_CONTROL=update-anything | no-folder | update-works (see goal.md)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { createClient } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { APP_START_SECRET_HEADER } from "@flow-state-dev/app/react";
import { freePort, intentFreeEnv, repoPath, type Host } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { openPluginsScreen } from "../../lib/workstation-screens.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const BIN = repoPath("packages", "workstation", "bin", "flow-state.mjs");
const TSX = repoPath("node_modules", ".bin", "tsx");
const KEY = "GOAL_NOTES_API_KEY";
/** A word of this run's own, so nothing can pass on words written in advance. */
const RUN = randomBytes(3).toString("hex");
/** The plugins, by what each is for. */
const NAMES = { plain: `plain-${RUN}`, changed: `changed-${RUN}`, paused: `paused-${RUN}`, asks: `asks-${RUN}`, breaks: `breaks-${RUN}` } as const;
const LATE = `late-${RUN}`;
const THROWN = `thrown-by-${RUN}`;
const words = (name: string, version: string) => `${name} draws ${version}`;

interface Served {
  host: Host;
  origin: string;
  page: Page;
  secret: string;
  starts(): number;
}

interface Shared {
  workdir: string;
  upstream: string;
  checkout: string;
  browser: Browser;
  env: Record<string, string>;
  /** The server running now: a leg that starts another puts it here. */
  now: { served: Served };
}

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=goal", "-c", "user.email=goal@example.invalid", ...args], { encoding: "utf8" });

/** A plugin's files: one page that draws its own words, or a kit that throws as it loads. */
function pluginFiles(name: string, version: string, { says = version, throws = false, keys = false } = {}): Record<string, string> {
  const kit = throws
    ? `throw new Error(${JSON.stringify(THROWN)});\n`
    : [
        'import { dirname, join } from "node:path";',
        'import { fileURLToPath } from "node:url";',
        'import { defineKit } from "@flow-state-dev/core";',
        'const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } };',
        "export default defineKit({",
        `  name: ${JSON.stringify(name)},`,
        "  requires: [WORKSTATION],",
        `  contributes: () => ({ [WORKSTATION.slots.pages]: { ${JSON.stringify(name)}: { title: ${JSON.stringify(name)}, entry: join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "page.tsx") } } }),`,
        "  install: () => ({ flows: [] }),",
        "});",
        "",
      ].join("\n");
  return {
    "package.json": `${JSON.stringify({ name, version, description: `The goal's ${name}.`, peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: keys ? { keys: [{ name: KEY, sentTo: "https://api.notes.example" }] } : {} }, null, 2)}\n`,
    "kit/index.ts": kit,
    "kit/bundle.mjs": kit,
    "ui/page.tsx": `export default function Page() {\n  return <p data-goal-words="">${words(name, says)}</p>;\n}\n`,
  };
}

function plant(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
}

/** Write `names` at `version` into the upstream's `plugins/`, and commit. */
function publish(upstream: string, plugins: readonly (readonly [string, Record<string, string>])[], message: string): void {
  for (const [name, files] of plugins) plant(join(upstream, "plugins", name), files);
  git(upstream, "add", "-A");
  git(upstream, "commit", "-q", "-m", message);
}

/** Start Workstation over `workdir` and open the address it printed. */
async function start(ctx: Pick<LegContext, "host">, { workdir, env, browser }: Pick<Shared, "workdir" | "env" | "browser">): Promise<Served> {
  const port = await freePort();
  const host = await ctx.host({ name: `flow-state start ${workdir}`, command: process.execPath, args: [join(HERE, "start.mjs"), "start", workdir, "--port", String(port), "--no-open"], cwd: workdir, env, port, ready: "/api/flows", readyLog: /fsd-start-secret=/, timeoutMs: 180_000 });
  const address = /App:\s+(\S*fsd-start-secret=\S+)/.exec(host.log())?.[1];
  if (address === undefined) throw new Error(`setup: start printed no address with a start secret:\n${host.log().slice(-1500)}`);
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await page.goto(address);
  await page.waitForFunction(() => (window as unknown as { __FSD_DEVTOOL_CONFIG__?: { userId?: string } }).__FSD_DEVTOOL_CONFIG__?.userId !== undefined, undefined, { timeout: 60_000 });
  return { host, origin: new URL(address).origin, page, secret: new URL(address).searchParams.get("fsd-start-secret")!, starts: () => host.log().split("\n").filter((line) => /^\s*API:/.test(line)).length };
}

/** The words `name`'s own page draws now, `""` when it draws none. */
async function drawn({ page, origin }: Served, name: string): Promise<string> {
  const at = page.locator("[data-goal-words]");
  await page.goto(`${origin}/?page=${name}`);
  return at.waitFor({ timeout: 20_000 }).then(() => at.innerText(), () => "");
}

/** Plugin `name`'s row on the Plugins screen, as it reads. */
async function rowText({ page, origin }: Served, name: string): Promise<string> {
  await openPluginsScreen(page, origin);
  const row = page.locator(`[data-plugin-row="${name}"]`);
  return row.waitFor({ timeout: 30_000 }).then(() => row.innerText(), () => "");
}

/** Make one guarded change as the page does, and answer its output. */
async function guarded<T>(served: Served, action: string, input: Record<string, unknown>): Promise<T> {
  const user = await served.page.evaluate(() => (window as unknown as { __FSD_DEVTOOL_CONFIG__: { userId: string } }).__FSD_DEVTOOL_CONFIG__.userId);
  const client = createClient({ userId: user, baseUrl: served.origin, fetcher: (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [APP_START_SECRET_HEADER]: served.secret } }) } as never);
  const sessionId = oneOffSessionId();
  const sent = await client.flow("app-admin-guarded").send(action, input, { sessionId });
  const ended = (await sent.wait()) as { id?: string };
  const request = (await client.sessions.requests(sessionId, { limit: 10, includeResultOutput: true })).find((each) => each.id === ended.id);
  if (request?.status !== "completed") throw new Error(`setup: ${action} ended ${request?.status}: ${JSON.stringify(request)}`);
  return request.result?.output as T;
}

await goal("app-kit › plugins follow the checkout", { model: "n/a", issue: "FIX-3551" })
  // Every newer version goes in, whoever changed the copy, switched it off, or is asked for a key.
  .control("update-anything", {
    patches: [
      { module: "packages/app/src/host/plugins/offered.ts", from: 'if \\(update\\?\\.why !== "next-start"\\) continue;', to: "if (update === undefined) continue;" },
      { module: "packages/app/src/host/plugins/offered.ts", from: "return install && asks\\.length === 0;", to: "return install;" },
    ],
    mustFail: ["b:changed-kept", "b:switched-off-kept", "b:asks-first"],
  })
  // Workstation as it was before: it reads no folder.
  .control("no-folder", {
    patches: [{ module: "packages/workstation/server/app.ts", from: "const updates = folder === undefined \\?", to: "const updates = true ?" }],
    mustFail: ["a:found"],
    legs: ["a"],
  })
  // The last plugin's new version loads, so nothing should be off.
  .control("update-works", { mustFail: ["b:broken-goes-off"] })
  .setup(async (ctx): Promise<Shared> => {
    const { scratch, say, defer } = ctx;
    const home = join(scratch, "home");
    const workdir = join(scratch, "work");
    const upstream = join(scratch, "upstream");
    const checkout = join(scratch, "checkout");
    for (const dir of [join(home, ".flow-state"), workdir, upstream]) mkdirSync(dir, { recursive: true });
    for (const dir of [workdir, upstream]) execFileSync("git", ["init", "-q", "-b", "main", dir]);
    git(workdir, "commit", "-q", "--allow-empty", "-m", "start");
    publish(upstream, Object.values(NAMES).map((name) => [name, pluginFiles(name, "1.0.0")] as const), "first versions");
    execFileSync("git", ["clone", "-q", upstream, checkout]);
    say("building Workstation's pages");
    const pages = join(scratch, "pages");
    const built = spawnSync(TSX, [repoPath("goals", "workstation-lab", "plugin-builder-changes-workstation", "pages.mts"), pages], { encoding: "utf8", env: { ...process.env, NODE_ENV: "production" }, timeout: 300_000 });
    if (built.status !== 0) throw new Error(`setup: the pages didn't build: ${(built.stderr || built.stdout).slice(-1500)}`);
    const env = intentFreeEnv(process.env, { HOME: home, NO_COLOR: "1", GOAL_CONTROL: "", GOAL_PAGES: pages, GOAL_PLUGINS: join(checkout, "plugins") });
    for (const name of Object.keys(env)) if (/^WORKSTATION_|_API_KEY$/.test(name)) delete env[name];
    const init = spawnSync(process.execPath, [BIN, "init", workdir, "--trust"], { env, encoding: "utf8", timeout: 120_000 });
    if (init.status !== 0) throw new Error(`setup: flow-state init --trust exited ${init.status}: ${`${init.stdout}${init.stderr}`.slice(-800)}`);
    const browser = await launchChromium();
    defer(() => browser.close());
    return { workdir, upstream, checkout, browser, env, now: { served: await start(ctx, { workdir, env, browser }) } };
  })
  .leg("a", "Discover lists the checkout's plugins; several installed there run after one approval and one restart", async ({ now, check, evidence, until }) => {
    const { served } = now;
    const { page } = served;
    await openPluginsScreen(page, served.origin);
    const tab = page.getByRole("tab", { name: "Discover" });
    if (!check("found", await tab.waitFor({ timeout: 15_000 }).then(() => true, () => false), "the Plugins screen has no Discover tab")) return;
    await tab.click();
    for (const name of Object.values(NAMES)) {
      const card = page.locator(`[data-discover="${name}"]`);
      if (!check("found", await card.waitFor({ timeout: 30_000 }).then(() => true, () => false), `Discover doesn't show ${name}`)) return;
      await card.getByRole("button", { name: /^Install/ }).click();
      await card.getByRole("button", { name: /^Don't install/ }).waitFor({ timeout: 60_000 });
    }
    await page.getByRole("button", { name: "Review and restart" }).click();
    const before = served.starts();
    await page.locator("[data-plugin-approval] [data-approve]").click({ timeout: 30_000 });
    if (!check("found", await until(() => served.starts() === before + 1, (up) => up, { ms: 180_000, every: 1_000 }), `no new server after the approval: ${served.host.log().slice(-1500)}`)) return;
    await page.waitForLoadState("load").catch(() => undefined);
    for (const name of Object.values(NAMES)) {
      const now = await until(() => drawn(served, name).catch(() => ""), (text) => text !== "", { ms: 60_000, every: 1_000 });
      check("found", now === words(name, "1.0.0"), `${name}'s page draws ${JSON.stringify(now)} after it was installed from Discover`);
    }
    evidence(`installed ${Object.values(NAMES).join(", ")} from Discover with one restart; each page draws its first words`);
  })
  .leg("b", "after a git pull and a start, each plugin runs the version it should", async (ctx) => {
    const { now, workdir, upstream, checkout, control, check, evidence, say } = ctx;
    const { page, origin } = now.served;
    // One has its updates turned off, in its panel.
    await openPluginsScreen(page, origin);
    await page.locator(`[data-plugin-row="${NAMES.paused}"] button`).first().click();
    const auto = page.getByRole("switch", { name: "Update automatically" });
    await auto.click({ timeout: 30_000 });
    await page.locator('[role="switch"][aria-label="Update automatically"][aria-checked="false"]').waitFor({ timeout: 30_000 });
    // One is changed by a Plugin Builder draft, staged and applied as its card does.
    plant(join(workdir, ".flow-state", "data", ".plugin-drafts", NAMES.changed), pluginFiles(NAMES.changed, "1.0.0", { says: "mine" }));
    await guarded(now.served, "stagePlugin", { draft: NAMES.changed, scope: "folder" });
    const shown = await guarded<{ hash: string }>(now.served, "previewPlugin", {});
    await guarded(now.served, "applyPlugin", { hash: shown.hash, scope: "folder" });

    await now.served.host.stop();
    say("pulling the new versions");
    publish(
      upstream,
      [
        ...[NAMES.plain, NAMES.changed, NAMES.paused].map((name) => [name, pluginFiles(name, "1.1.0")] as const),
        [NAMES.asks, pluginFiles(NAMES.asks, "1.1.0", { keys: true })],
        [NAMES.breaks, pluginFiles(NAMES.breaks, "1.1.0", { throws: control !== "update-works" })],
        [LATE, pluginFiles(LATE, "1.0.0")],
      ],
      "new versions",
    );
    git(checkout, "pull", "-q", "--ff-only");
    now.served = await start(ctx, ctx);
    const { served } = now;

    const pages: Record<string, string> = {};
    for (const name of Object.values(NAMES)) pages[name] = await drawn(served, name);
    check("plain-updated", pages[NAMES.plain] === words(NAMES.plain, "1.1.0"), `its page draws ${JSON.stringify(pages[NAMES.plain])}`);
    check("changed-kept", pages[NAMES.changed] === words(NAMES.changed, "mine"), `the changed copy's page draws ${JSON.stringify(pages[NAMES.changed])}`);
    check("switched-off-kept", pages[NAMES.paused] === words(NAMES.paused, "1.0.0"), `its page draws ${JSON.stringify(pages[NAMES.paused])}`);
    const asks = await rowText(served, NAMES.asks);
    check("asks-first", pages[NAMES.asks] === words(NAMES.asks, "1.0.0") && asks.includes(KEY), `its page draws ${JSON.stringify(pages[NAMES.asks])} and its row says ${JSON.stringify(asks)}`);
    const broke = await rowText(served, NAMES.breaks);
    const onRow = served.page.locator(`[data-plugin-row="${NAMES.breaks}"]`);
    check("broken-goes-off", pages[NAMES.breaks] === "" && broke.includes(THROWN) && (await onRow.getByRole("button", { name: "Review and turn on" }).count()) === 1, `its page draws ${JSON.stringify(pages[NAMES.breaks])} and its row says ${JSON.stringify(broke)}`);
    await served.page.screenshot({ path: join(ctx.scratch, "installed.png") });
    await served.page.getByRole("tab", { name: "Discover" }).click();
    const late = served.page.locator(`[data-discover="${LATE}"]`);
    const found = await late.waitFor({ timeout: 30_000 }).then(() => late.innerText(), () => "");
    await served.page.screenshot({ path: join(ctx.scratch, "discover.png") });
    check("found", /Install/.test(found), `the plugin the pull added shows on Discover as ${JSON.stringify(found)}`);
    evidence(`pages draw ${JSON.stringify(pages)}`);
    evidence(`the row that asks: ${JSON.stringify(asks.replace(/\s+/g, " "))}; the one that broke: ${JSON.stringify(broke.replace(/\s+/g, " ").slice(0, 300))}`);
    evidence(`screenshots in ${ctx.scratch}`);
  })
  .run();
