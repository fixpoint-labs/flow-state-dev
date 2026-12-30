/**
 * Runs inside the project the packed-install check installs Workstation into,
 * and does what someone who installed it does: `flow-state init --trust` a git
 * repository, `flow-state doctor` it, then `flow-state start` it and read the
 * page, one of its assets, and the team's flows from the address it prints.
 * Its trust record and key file go under a home of its own.
 *
 * Before it runs anything, it reads the installed package: it must hold the
 * built command, server and pages and the starter team, and none of the
 * checkout's source. The command runs `cli/bin.ts` through tsx when that file
 * is beside it, so a tarball that shipped the source would run the source.
 *
 * No model key is set: a fresh install must start without one.
 *
 * Exits 0 and prints `workstation: ok` on success; anything else exits 1 with
 * the step that failed.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The running command, stopped before a failure exits. */
let child;
const fail = (step, detail) => {
  child?.kill("SIGTERM");
  console.error(`workstation: FAIL at ${step}: ${detail}`);
  process.exit(1);
};

// ---- the installed package ---------------------------------------------------
const installed = realpathSync(join(process.cwd(), "node_modules", "@flow-state-dev", "workstation"));
for (const file of ["bin/flow-state.mjs", "dist/cli/bin.js", "dist/server/app.js", "dist/fsdev.config.mjs", "dist-client/index.html", "workforce"]) {
  if (!existsSync(join(installed, file))) fail("contents", `the installed package has no ${file}`);
}
for (const dir of ["cli", "server", "src", "test", "scripts"]) {
  if (existsSync(join(installed, dir))) fail("contents", `the installed package ships ${dir}/`);
}

// ---- the installed command ----------------------------------------------------
const bin = join(process.cwd(), "node_modules", ".bin", "flow-state");
if (!existsSync(bin)) fail("bin", "npm linked no flow-state command");
// No key of the runner's reaches the app: a fresh install has none.
const home = mkdtempSync(join(tmpdir(), "workstation-home-"));
const env = { ...process.env, HOME: home, ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", NO_COLOR: "1" };
const appDir = join(mkdtempSync(join(tmpdir(), "workstation-app-")), "my-team");
execFileSync("git", ["init", "-q", appDir]);

const init = spawnSync(bin, ["init", appDir, "--trust"], { env, encoding: "utf8", timeout: 30_000 });
if (init.status !== 0) fail("init", `exited ${init.status}: ${`${init.stderr}${init.stdout}`.trim().slice(-600)}`);
if (!existsSync(join(appDir, ".flow-state", "settings.json"))) fail("init", `wrote no .flow-state/settings.json in ${appDir}`);

const doctor = spawnSync(bin, ["doctor", appDir], { env, encoding: "utf8", timeout: 120_000 });
if (doctor.error !== undefined || doctor.status === null) fail("doctor", `did not finish: ${doctor.error ?? doctor.signal}`);
if (!/Trust\s+trusted/.test(`${doctor.stdout}${doctor.stderr}`)) fail("doctor", `didn't say the folder is trusted: ${`${doctor.stdout}${doctor.stderr}`.trim().slice(-600)}`);

child = spawn(bin, ["start", appDir, "--port", "0", "--no-open"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
child.stdout.on("data", (d) => (log += String(d)));
child.stderr.on("data", (d) => (log += String(d)));
const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));

let origin;
for (let waited = 0; waited < 45_000 && origin === undefined; waited += 250) {
  const running = /App:\s+(http:\/\/\S+)/.exec(log);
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
  console.log(`workstation: ok (${origin} serves ${script} and /api/flows for ${appDir})`);
} catch (error) {
  fail("read", String(error?.message ?? error));
}
child.kill("SIGTERM");
const code = await exited;
if (code !== 0) fail("stop", `exited ${code} on SIGTERM`);
