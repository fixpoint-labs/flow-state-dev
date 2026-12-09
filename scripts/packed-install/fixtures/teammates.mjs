/**
 * Runs inside the project the packed-install check installs Teammates into,
 * and does what someone who installed it does: `teammates init` an app folder,
 * `teammates doctor` it, copy in the example kit the package ships and
 * `teammates kit pack` it. Then what the friend they send it to does: `init` a
 * folder of their own, `teammates kit add` the file, and `teammates start`
 * that folder, reading the page, one of its assets, the team's flows, the kit's
 * built screens and the kit exported again from the address it prints. A kit
 * that fails to load stops `start`.
 *
 * Before it runs anything, it reads the installed package: it must hold the
 * built command, server and pages and the starter team, and none of the
 * checkout's source. The command runs `cli/bin.ts` through tsx when that file
 * is beside it, so a tarball that shipped the source would run the source.
 *
 * No model key is set: a fresh install must start without one.
 *
 * Exits 0 and prints `teammates: ok` on success; anything else exits 1 with
 * the step that failed.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The running command, stopped before a failure exits. */
let child;
const fail = (step, detail) => {
  child?.kill("SIGTERM");
  console.error(`teammates: FAIL at ${step}: ${detail}`);
  process.exit(1);
};

// ---- the installed package ---------------------------------------------------
const installed = realpathSync(join(process.cwd(), "node_modules", "@flow-state-dev", "teammates"));
for (const file of ["bin/teammates.mjs", "dist/cli/bin.js", "dist/server/main.js", "dist/fsdev.config.mjs", "dist/sdk/index.js", "dist-client/index.html", "workforce", "examples/kits/release-notes/kit.json"]) {
  if (!existsSync(join(installed, file))) fail("contents", `the installed package has no ${file}`);
}
for (const dir of ["cli", "server", "src", "test", "scripts"]) {
  if (existsSync(join(installed, dir))) fail("contents", `the installed package ships ${dir}/`);
}

// ---- the installed command ----------------------------------------------------
const bin = join(process.cwd(), "node_modules", ".bin", "teammates");
if (!existsSync(bin)) fail("bin", "npm linked no teammates command");
// No key of the runner's reaches the app: a fresh install has none.
const env = { ...process.env, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", NO_COLOR: "1" };
const home = mkdtempSync(join(tmpdir(), "teammates-app-"));
const appDir = join(home, "my-team");
const run = (step, argv) => {
  const res = spawnSync(bin, argv, { env, encoding: "utf8", timeout: 60_000 });
  if (res.status !== 0) fail(step, `exited ${res.status ?? res.signal}: ${`${res.stderr}${res.stdout}`.trim().slice(-600)}`);
  return res;
};

run("init", ["init", appDir, "--yes"]);
if (!existsSync(join(appDir, "teammates.json"))) fail("init", `wrote no teammates.json in ${appDir}`);

const doctor = spawnSync(bin, ["doctor", appDir], { env, encoding: "utf8", timeout: 30_000 });
if (doctor.error !== undefined || doctor.status === null) fail("doctor", `did not finish: ${doctor.error ?? doctor.signal}`);
if (!/teammates\.json/.test(`${doctor.stdout}${doctor.stderr}`)) fail("doctor", `said nothing about the app folder: ${`${doctor.stdout}${doctor.stderr}`.trim().slice(-600)}`);

// ---- a kit, packed and sent to a friend ---------------------------------------
cpSync(join(installed, "examples", "kits", "release-notes"), join(appDir, "kits", "release-notes"), { recursive: true });
const packs = join(home, "outbox");
run("kit pack", ["kit", "pack", "release-notes", "--app", appDir, "--out", packs]);
const packed = readdirSync(packs);
if (packed.length !== 1) fail("kit pack", `wrote ${packed.length} files to ${packs}: ${packed.join(", ")}`);
const friend = join(home, "friends-team");
run("friend's init", ["init", friend, "--yes"]);
run("kit add", ["kit", "add", join(packs, packed[0]), "--app", friend, "--yes"]);
if (!existsSync(join(friend, "kits", "release-notes", "kit.json"))) fail("kit add", `installed nothing in ${friend}/kits/release-notes`);

child = spawn(bin, ["start", friend, "--port", "0", "--no-open"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
child.stdout.on("data", (d) => (log += String(d)));
child.stderr.on("data", (d) => (log += String(d)));
const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));

let origin;
for (let waited = 0; waited < 45_000 && origin === undefined; waited += 250) {
  const running = /running at (http:\/\/\S+)/.exec(log);
  if (running !== null) origin = new URL(running[1]).origin;
  else if (child.exitCode !== null) fail("start", `exited ${child.exitCode}: ${log.trim().slice(-600)}`);
  else await new Promise((r) => setTimeout(r, 250));
}
if (origin === undefined) fail("start", `printed no address: ${log.trim().slice(-600)}`);

try {
  const page = await fetch(`${origin}/`);
  const html = await page.text();
  if (!page.ok || !/text\/html/.test(page.headers.get("content-type") ?? "")) fail("index", `status ${page.status}`);
  const script = /<script[^>]*\ssrc="([^"]+\.js)"/.exec(html)?.[1];
  if (script === undefined) fail("index", `no <script src> in the page: ${html.slice(0, 300)}`);
  const asset = await fetch(new URL(script, origin));
  if (!asset.ok || !/javascript/.test(asset.headers.get("content-type") ?? "")) fail("asset", `${script}: ${asset.status} ${asset.headers.get("content-type")}`);
  const api = await fetch(`${origin}/api/flows`);
  if (api.status !== 200) fail("api", `/api/flows: ${api.status}`);
  // The kit's screens are built at start from the installed esbuild and tailwindcss.
  const screens = await fetch(`${origin}/api/flows/teammates-kit-screens/release-notes.js`);
  if (!screens.ok || !/javascript/.test(screens.headers.get("content-type") ?? "")) fail("kit screens", `release-notes.js: ${screens.status}: ${log.trim().slice(-600)}`);
  const exported = await fetch(`${origin}/api/flows/teammates-kits/release-notes.teammates-kit`);
  if (!exported.ok) fail("kit export", `${exported.status}: ${await exported.text()}`);
  console.log(`teammates: ok (${origin} serves ${script}, /api/flows and the kit's screens for ${friend}, with the kit ${packed[0]} added and exported again)`);
} catch (error) {
  fail("read", String(error?.message ?? error));
}
child.kill("SIGTERM");
const code = await exited;
if (code !== 0) fail("stop", `exited ${code} on SIGTERM`);
