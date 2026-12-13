/**
 * Goal check — the super app starts Teammates with the `teammates` command, on
 * the one folder it names, and that folder's `.flow-state/` is what opens.
 *
 * The real `apps/super-app/run.mjs serve`, Teammates alone, behind its sign-in,
 * with `SUPER_APP_TEAMMATES_FOLDER` naming a missing folder on a temp path. The
 * super app clones this checkout's branch there (shallow, as on Railway), so the
 * `.flow-state/` that opens is the one the branch commits, never trusted.
 * No model is called: the check reads the start, not a conversation.
 *
 * Assertions:
 *
 *   signed-out   GET /teammates/ with no cookie answers the sign-in redirect.
 *   page         Signed in, GET /teammates/ answers 200 with Teammates' page.
 *   banner       Teammates' own start banner reads `Folder: <the folder>  (named)`.
 *   store        Teammates' store exists under `<folder>/.flow-state/data/teammates/`.
 *
 * Controls:
 *
 *   no-folder-arg  the super app runs `teammates start` with no folder. The
 *                  banner is not `(named)`, so `banner` must FAIL.
 *
 * `GOAL_CONTROL=list` prints them.
 *
 * Run: pnpm tsx goals/teammates-lab/the-super-app-opens-it-on-a-folder/run.mts
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT, runGoal } from "../../lib/index.mts";
import { assertPatched, modulePatchEnv, type ModulePatch } from "../../lib/module-patch.mts";
import { sleep } from "../../lib/time.mts";

const CONTROL = process.env.GOAL_CONTROL ?? "";
const CONTROLS = ["no-folder-arg"] as const;
if (CONTROL === "list") {
  console.log(`controls: ${CONTROLS.join(", ")}`);
  process.exit(0);
}
if (CONTROL !== "" && !(CONTROLS as readonly string[]).includes(CONTROL)) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${CONTROLS.join(", ")}`);
  process.exit(2);
}

/** The control's one change: the folder argument dropped from the super app's `teammates start`. */
const NO_FOLDER_ARG: ModulePatch[] = [{ module: "apps/super-app/apps.mjs", from: String.raw`"start", TEAMMATES_FOLDER, `, to: `"start", ` }];

const START_TIMEOUT_MS = 240_000;
const USERNAME = "goal";
const PASSWORD = randomBytes(12).toString("base64url");

/** A free loopback port for the proxy. */
async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

await runGoal(async (failures, tell) => {
  const note = (assertion: string, why: string): void => {
    failures.push(`${CONTROL === "" ? "" : `[control ${CONTROL}] `}${assertion} — ${why}`);
  };
  const branch = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).stdout.trim();
  if (branch === "" || branch === "HEAD") throw new Error("setup: this checkout is on no branch, so there is nothing to clone");

  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "super-app-teammates-folder-")));
  // Missing: the super app clones the branch into it, as on a fresh Railway volume.
  const folder = join(scratch, "flow-state-dev");
  const mark = join(scratch, "patch-mark");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;

  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("TEAMMATES_") || key.startsWith("SUPER_APP_")) delete env[key];
  Object.assign(env, {
    PORT: String(port),
    HOST: "127.0.0.1",
    SUPER_APP_ONLY: "teammates",
    SUPER_APP_USERNAME: USERNAME,
    SUPER_APP_PASSWORD: PASSWORD,
    SUPER_APP_TEAMMATES_FOLDER: folder,
    SUPER_APP_TEAMMATES_REPO: REPO_ROOT,
    SUPER_APP_TEAMMATES_BRANCH: branch,
    ...(CONTROL === "no-folder-arg" ? modulePatchEnv(NO_FOLDER_ARG, REPO_ROOT, mark) : {}),
  });

  let output = "";
  const app = spawn(process.execPath, [join(REPO_ROOT, "apps/super-app/run.mjs"), "serve"], { cwd: REPO_ROOT, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  app.stdout.on("data", (chunk) => (output += chunk));
  app.stderr.on("data", (chunk) => (output += chunk));
  let exited: number | null | undefined;
  app.once("exit", (code) => (exited = code));

  try {
    // ---- signed in: wait for Teammates' page through the proxy
    const signIn = async (): Promise<string | undefined> => {
      const res = await fetch(`${origin}/sign-in`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ username: USERNAME, password: PASSWORD, next: "/teammates/" }).toString(),
      }).catch(() => undefined);
      return res?.status === 303 ? res.headers.get("set-cookie")?.split(";")[0] : undefined;
    };
    let cookie: string | undefined;
    let page: { status: number; body: string } | undefined;
    for (const deadline = Date.now() + START_TIMEOUT_MS; Date.now() < deadline && exited === undefined; await sleep(500)) {
      cookie ??= await signIn();
      if (cookie === undefined) continue;
      const res = await fetch(`${origin}/teammates/`, { headers: { cookie, accept: "text/html" }, redirect: "manual" }).catch(() => undefined);
      if (res === undefined) continue;
      page = { status: res.status, body: await res.text() };
      if (res.status === 200) break;
    }
    if (page?.status !== 200 || !/<title>Teammates<\/title>/.test(page.body)) {
      note("page", `signed in, GET /teammates/ answered ${page?.status ?? "nothing"}${exited === undefined ? "" : ` (the super app exited ${exited})`}`);
    }

    // ---- signed out: the sign-in redirect, not the page
    const out = await fetch(`${origin}/teammates/`, { headers: { accept: "text/html" }, redirect: "manual" }).catch(() => undefined);
    const location = out?.headers.get("location") ?? "";
    if (out?.status !== 302 || !location.startsWith("/sign-in")) {
      note("signed-out", `GET /teammates/ with no cookie answered ${out?.status ?? "nothing"} ${location}`);
    }

    // ---- banner: Teammates' own line, read from its output, never apps.mjs' arguments
    const banners = tell.over("banner", [...output.matchAll(/Folder: (.+?) {2}\(([^)]+)\)/g)].map((m) => ({ path: m[1]!, why: m[2]! })));
    const named = banners.find((b) => b.path === folder && b.why === "named");
    if (named === undefined) {
      note("banner", `Teammates' banner reads ${banners.length === 0 ? "nothing" : banners.map((b) => `"${b.path} (${b.why})"`).join(", ")}, not "${folder} (named)"`);
    }

    // ---- store: on disk, under the named folder's .flow-state
    const store = join(folder, ".flow-state", "data", "teammates");
    const stored = tell.over("store", existsSync(store) ? readdirSync(store) : [], { emptyIs: "graded below as a failure, not a blind read" });
    if (stored.length === 0) note("store", `nothing under ${store}`);

    if (CONTROL !== "") assertPatched(NO_FOLDER_ARG, REPO_ROOT, mark);
    if (failures.length > 0) console.error(`--- the super app's output ---\n${output.split("\n").slice(-60).join("\n")}`);
    return {
      failures,
      evidence: `signed-in GET /teammates/ 200 "Teammates"; signed-out ${out?.status} -> ${location}; banner "Folder: ${named?.path}  (named)"; store ${store} holds ${stored.join(", ")}`,
    };
  } finally {
    try {
      process.kill(-app.pid!, "SIGTERM");
    } catch {}
    for (let i = 0; i < 50 && exited === undefined; i += 1) await sleep(100);
    try {
      process.kill(-app.pid!, "SIGKILL");
    } catch {}
    rmSync(scratch, { recursive: true, force: true });
  }
});
