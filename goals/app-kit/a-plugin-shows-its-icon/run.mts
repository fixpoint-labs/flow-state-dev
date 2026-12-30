/**
 * Goal check: a plugin's own icon shows where the operator approves it and in the plugin list, one
 * without gets the page's plug, and an icon that carries a script and a remote picture runs and
 * loads nothing. See goal.md.
 *
 * Model-free. The real `flow-state start` over a scratch trusted folder, serving the package's pages
 * built from this checkout. Headless Chromium picks each pack on the Settings screen. The drawn
 * pixels are read from a screenshot of the page, never from the address in the element.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-shows-its-icon/run.mts
 * Control: GOAL_CONTROL=not-sent (see goal.md)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator } from "playwright";
import { freePort, intentFreeEnv, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PACKAGE = repoPath("packages", "workstation");
const BIN = join(PACKAGE, "bin", "flow-state.mjs");

await goal("app-kit › a plugin shows its icon", { model: "n/a", issue: "FIX-3368" })
  // The server never reads the icon, so every plugin looks alike.
  .control("not-sent", {
    patches: [{ module: "packages/app/src/host/plugins/icon.ts", from: 'if \\(typeof icon !== "string"\\) return undefined;', to: "return undefined;" }],
    mustFail: ["a:approval", "a:list", "b:inert"],
  })
  .setup(async (ctx) => {
    const { scratch, say, defer } = ctx;
    const home = join(scratch, "home");
    const workdir = join(scratch, "work");
    mkdirSync(home, { recursive: true });
    execFileSync("git", ["init", "-q", workdir]);
    const env = intentFreeEnv(process.env, { HOME: home, NO_COLOR: "1" });
    for (const name of Object.keys(env)) if (/^WORKSTATION_/.test(name)) delete env[name];
    const workstation = (...args: string[]) => {
      const ran = spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8", timeout: 120_000 });
      if (ran.status !== 0) throw new Error(`setup: workstation ${args[0]} exited ${ran.status}: ${`${ran.stdout}${ran.stderr}`.slice(-800)}`);
    };
    workstation("init", workdir, "--trust");

    /** Every request an icon makes, by the marker in its address. */
    const hits: string[] = [];
    const beacon = createServer((request, response) => {
      hits.push(request.url ?? "");
      response.end();
    });
    await new Promise<void>((resolve) => beacon.listen(0, "127.0.0.1", resolve));
    defer(() => beacon.close());
    const at = `http://127.0.0.1:${(beacon.address() as AddressInfo).port}`;
    const loud = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" onload="fetch('${at}/onload')"><script>fetch("${at}/script")</script><rect width="8" height="8" fill="#ff0000"/><image href="${at}/image" width="8" height="8"/></svg>`;

    say("building Workstation's pages");
    const built = spawnSync(join(PACKAGE, "node_modules", ".bin", "vite"), ["build", "--logLevel", "error"], { cwd: PACKAGE, encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } });
    if (built.status !== 0) throw new Error(`setup: vite build failed: ${(built.stderr || built.stdout).slice(-1500)}`);
    const packs = join(scratch, "packs");
    for (const [name, from] of [["decision-log", repoPath("examples", "plugins", "decision-log")], ["loud-icon", join(HERE, "fixtures", "loud-icon")], ["plain", join(HERE, "fixtures", "plain")]] as const) {
      const source = join(scratch, "source", name);
      cpSync(from, source, { recursive: true, filter: (path) => !path.includes("node_modules") });
      if (name === "loud-icon") writeFileSync(join(source, "icon.svg"), loud);
      workstation("pack", source, "--out", packs);
    }

    const port = await freePort();
    const host = await ctx.host({ name: "flow-state start", command: process.execPath, args: [BIN, "start", workdir, "--port", String(port), "--no-open"], cwd: workdir, env, port, ready: "/api/flows", readyLog: /fsd-start-secret=/ });
    const address = /App:\s+(\S*fsd-start-secret=\S+)/.exec(host.log())![1]!;
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
    await page.goto(address);
    await page.locator("text=Chief of Staff").first().waitFor({ timeout: 60_000 });
    const starts = () => host.log().split("\n").filter((line) => /^\s*API:/.test(line)).length;
    const openPlugins = async () => {
      await page.goto(`${new URL(address).origin}/?screen=settings`);
      await page.locator("[data-plugin-install]").waitFor({ timeout: 60_000 });
    };
    /** The install of pack `name`, as the approval draws it. */
    const upload = async (name: string) => {
      await page.locator('[data-plugin-install] input[type="file"]').setInputFiles(join(packs, `${name}-1.0.0.fsd-plugin`));
      const install = page.locator(`[data-plugin-approval] [data-plugin="${name}"]`);
      await install.waitFor({ timeout: 30_000 });
      return install;
    };
    /** The colors the icon in `row` is drawn in, off a screenshot decoded in the page. */
    const colors = async (row: Locator) => {
      const shot = (await row.locator("[data-plugin-icon]").screenshot()).toString("base64");
      return page.evaluate(async (png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
        const draw = canvas.getContext("2d")!;
        draw.drawImage(image, 0, 0);
        const data = draw.getImageData(0, 0, image.width, image.height).data;
        const seen = new Map<string, number>();
        for (let i = 0; i < data.length; i += 4) {
          const hex = `#${[data[i]!, data[i + 1]!, data[i + 2]!].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
          seen.set(hex, (seen.get(hex) ?? 0) + 1);
        }
        return [...seen].filter(([, count]) => count > 20).map(([hex]) => hex);
      }, shot);
    };
    const shots = process.env.GOAL_SHOTS;
    const shoot = async (name: string) => {
      if (shots !== undefined) await page.locator("[data-plugin-manager]").screenshot({ path: join(shots, `${name}.png`) });
    };
    return { page, host, hits, loud, starts, openPlugins, upload, colors, shoot };
  })
  .leg("a", "the example's own icon is on its approval, and on its row once it is installed", async ({ page, starts, openPlugins, upload, colors, shoot, check, evidence, until }) => {
    // Two colors only the example's icon file holds.
    const own = (seen: string[]) => seen.includes("#c3c6f3") && seen.includes("#4358cf");
    await openPlugins();
    const approval = await colors(await upload("decision-log"));
    await shoot("icon-approval");
    check("approval", own(approval), `the approval draws ${approval.join(", ")}`);
    const before = starts();
    await page.getByRole("button", { name: "Approve and restart" }).click();
    if (!check("list", await until(() => starts() > before, (up) => up, { ms: 120_000, every: 500 }), "no new server after the approved restart")) return;
    await until(() => openPlugins().then(() => true, () => false), (ok) => ok, { ms: 60_000, every: 1_000 });
    const row = page.locator('[data-plugin-row="decision-log"][data-state="ready"]');
    await row.waitFor({ timeout: 30_000 });
    const listed = await colors(row);
    await shoot("icon-list");
    check("list", own(listed), `the list draws ${listed.join(", ")}`);
    evidence(`its colors are on the approval and on its row`);
  })
  .leg("b", "a plugin without one gets the page's plug, and a hostile icon is drawn and does nothing", async ({ page, hits, loud, openPlugins, upload, colors, check, evidence, until }) => {
    await openPlugins();
    const plain = await upload("plain");
    check("neutral", (await plain.locator('[data-plugin-icon="none"]').count()) === 1, "the plugin without an icon has no mark, or another one");
    const seen = await colors(await upload("loud-icon"));
    await page.waitForTimeout(1_500);
    check("inert", seen.includes("#ff0000"), `the hostile icon isn't drawn, so nothing was tried: ${seen.join(", ")}`);
    check("inert", hits.length === 0, `the icon reached the network: ${hits.join(", ")}`);
    // The same file put into a page's own markup does reach it, so the silence above means something.
    await page.evaluate((svg) => void document.body.insertAdjacentHTML("beforeend", svg), loud);
    const reached = await until(() => hits.length, (count) => count > 0, { ms: 10_000, every: 200 });
    check("inert", reached > 0, "the same icon inline reached nothing either, so this proves nothing");
    evidence(`drawn, 0 requests; the same file inline made ${hits.length}`);
  })
  .run();
