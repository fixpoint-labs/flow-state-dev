/**
 * Goal check: every app on the kit gets one sign-in, from the app host. Off
 * loopback a kit app needs its `<APP>_PASSWORD_HASH`, and no resolver of its
 * own gets it around that; behind the sign-in, the network guard still refuses
 * the default resolver. `fsdev serve` is the same host with no sign-in of its
 * own, and keeps its rule (FIX-3198).
 *
 * Model-free. Runs two fixture apps built only on `createAppCli`
 * (`fixture/sign-in-app`: `fixed-app`, whose resolver answers one user, and
 * `open-app`, on the default resolver) and `fsdev serve` over two configs, as
 * real processes, and reads their exit codes, whether their port takes a
 * connection, and their HTTP and WebSocket answers from outside the process.
 *
 * Run: pnpm tsx goals/app-kit/the-host-signs-callers-in/run.mts
 * Controls: GOAL_CONTROL=resolver-rule-only, GOAL_CONTROL=gate-skips-guard (see goal.md)
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "@flow-state-dev/node/sign-in";
import { freePort, REPO_ROOT } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_DIR = join(HERE, "fixture", "sign-in-app");
const FIXED = join(APP_DIR, "fixed-bin.mts");
const OPEN = join(APP_DIR, "open-bin.mts");
const FSDEV = join(REPO_ROOT, "packages", "fsdev", "bin", "fsdev.ts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const PASSWORD = "a long enough password";
const BEARER = "goal-bearer-secret-0123456789abcdef";
/** The user an unsigned-in caller names: `fixed-app`'s operator, to show naming it gets nothing. */
const OPERATOR_GUESS = "operator";

/** Whether 127.0.0.1:`port` takes a connection. */
function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

/**
 * Run a command that should refuse: wait until it exits, or until its port takes a connection, or
 * `ms` passes. Whatever it did, its whole process group is stopped before this returns.
 */
async function refusal(args: string[], env: NodeJS.ProcessEnv, port: number, cwd = HERE, ms = 45_000): Promise<{ status: number | null; out: string; bound: boolean }> {
  const child = spawn(TSX, args, { env, cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (c) => (out += String(c)));
  child.stderr.on("data", (c) => (out += String(c)));
  let status: number | null = null;
  let exited = false;
  child.on("exit", (code) => {
    status = code;
    exited = true;
  });
  let bound = false;
  const deadline = Date.now() + ms;
  while (!exited && Date.now() < deadline) {
    if (await portOpen(port)) {
      bound = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!exited) {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // Gone already.
    }
  }
  return { status, out, bound };
}

/** The status line a raw WebSocket upgrade on `path` is answered with. */
function upgradeStatus(port: number, path: string, cookie?: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n` +
          `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${cookie === undefined ? "" : `Cookie: ${cookie}\r\n`}\r\n`,
      );
    });
    let text = "";
    const done = () => {
      socket.destroy();
      resolve(text.split("\r\n")[0] ?? "");
    };
    socket.on("data", (chunk) => {
      text += String(chunk);
      if (text.includes("\r\n")) done();
    });
    socket.on("error", done);
    socket.on("end", done);
    setTimeout(done, 5_000).unref();
  });
}

/** Run one action on `origin` with `headers`, and read its stored output; `undefined` when refused. */
async function action(origin: string, flow: string, name: string, headers: Record<string, string>, body: Record<string, unknown> = {}): Promise<{ status: number; output?: Record<string, unknown> }> {
  const sessionId = `goal-${Math.random().toString(36).slice(2)}`;
  const sent = await fetch(`${origin}/api/flows/${flow}/${sessionId}/actions/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ input: {}, sessionId, ...body }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!sent.ok) return { status: sent.status };
  const id = ((await sent.json()) as { request?: { id?: string } }).request?.id;
  const who = typeof body.userId === "string" ? `&userId=${body.userId}` : "";
  for (let i = 0; i < 100; i++) {
    const read = await fetch(`${origin}/api/flows/${flow}/requests/${id}/status?include_result_output=true${who}`, { headers });
    const status = (await read.json()) as { result?: { output?: unknown }; status?: string };
    if (status.result?.output !== undefined) return { status: sent.status, output: status.result.output as Record<string, unknown> };
    if (status.status === "failed") return { status: 500 };
    await new Promise((r) => setTimeout(r, 100));
  }
  return { status: 504 };
}

await goal("app-kit › the host signs callers in", { model: "n/a", issue: "FIX-3198" })
  // A kit app's start takes serve()'s rule: a resolver of its own lets it onto a network with no sign-in.
  .control("resolver-rule-only", {
    patches: [{ module: "packages/app/src/host/cli/sign-in.ts", from: "if \\(isLoopbackHost\\(host\\)\\) return undefined;", to: "return undefined;" }],
    mustFail: ["a:closed"],
    alsoRed: ["a:exit", "a:named"],
    legs: ["a"],
  })
  // The host skips serve()'s guard while its sign-in is on: a signed-in caller could name any user.
  .control("gate-skips-guard", {
    patches: [{ module: "packages/app/src/host/server/serve-host.ts", from: "allowUnauthenticated: options\\.allowUnauthenticated,\\n    signIn,", to: "allowUnauthenticated: options.allowUnauthenticated || signIn !== undefined,\n    signIn," }],
    mustFail: ["c:closed"],
    alsoRed: ["c:exit", "c:named"],
    legs: ["c"],
  })
  .setup(async ({ scratch }) => {
    const home = join(scratch, "home");
    mkdirSync(home, { recursive: true });
    // The goal's home; no fsdev flag, and no sign-in variable, from the shell.
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !key.startsWith("FSDEV_") && !/_(PASSWORD_HASH|SECURE_COOKIE|ALLOW_HTTP|TRUST_PROXY)$/.test(key)) env[key] = value;
    }
    env.HOME = home;
    const roots: Record<string, string> = {};
    for (const [bin, name] of [[FIXED, "fixed"], [OPEN, "open"]] as const) {
      const root = join(scratch, "work", name);
      mkdirSync(root, { recursive: true });
      const init = spawnSync(TSX, [bin, "init", root, "--trust"], { cwd: scratch, env, encoding: "utf8", timeout: 60_000 });
      if (init.status !== 0) throw new Error(`${name} init failed: ${init.stdout}${init.stderr}`);
      roots[name] = root;
    }
    mkdirSync(join(APP_DIR, "dist"), { recursive: true });
    writeFileSync(join(APP_DIR, "dist", "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>App</title></head><body>the app's page</body></html>`);
    return { env, roots, hash: hashPassword(PASSWORD) };
  })
  .it("the apps are built on the kit alone", ({ check }) => {
    for (const file of readdirSync(APP_DIR).filter((f) => /\.(m?ts|mjs)$/.test(f))) {
      check("anti-game", !/@flow-state-dev\/(workstation|fsdev)/.test(readFileSync(join(APP_DIR, file), "utf8")), `${file} imports Workstation or fsdev`);
    }
  })
  .leg("a", "no hash: start --host 0.0.0.0 exits 2 and the port refuses a connect, though the app's resolver answers one user", async ({ env, roots, check, evidence }) => {
    const port = await freePort();
    const ran = await refusal([FIXED, "start", roots.fixed!, "--host", "0.0.0.0", "--port", String(port), "--no-open"], env, port);
    check("closed", !ran.bound && !(await portOpen(port)), `fixed-app bound 0.0.0.0:${port} with no hash: ${ran.out.slice(-400)}`);
    check("exit", ran.status === 2, `fixed-app start exited ${ran.status}, not 2: ${ran.out.slice(-400)}`);
    check("named", ran.out.includes("FIXED_APP_PASSWORD_HASH") && ran.out.includes("fixed-app hash-password"), `the refusal doesn't name the variable and the command: ${ran.out.slice(-400)}`);
    evidence(`exit ${ran.status}, port ${port} closed`);
  })
  .leg("b", "hash set: a page goes to /sign-in, the API and a WebSocket get 401; signed in, a flow runs as the operator, and after exit 75 the cookie still works", async ({ env, roots, hash, host, check, evidence, until }) => {
    const port = await freePort();
    const server = await host({
      name: "fixed-app start (sign-in)",
      command: TSX,
      args: [FIXED, "start", roots.fixed!, "--host", "0.0.0.0", "--port", String(port), "--no-open"],
      cwd: roots.fixed!,
      env: { ...env, FIXED_APP_PASSWORD_HASH: hash, FIXED_APP_ALLOW_HTTP: "1" },
      port,
      ready: "/healthz",
    });
    const origin = server.origin;
    const page = await fetch(`${origin}/`, { headers: { accept: "text/html" }, redirect: "manual" });
    check("page", page.status === 302 && (page.headers.get("location") ?? "").startsWith("/sign-in"), `a page load answered ${page.status} → ${page.headers.get("location")}`);
    const api = await action(origin, "notes", "whoami", {}, { userId: OPERATOR_GUESS });
    check("api", api.status === 401, `the API answered ${api.status} with no cookie`);
    const socket = await upgradeStatus(port, `/api/flows/users/${OPERATOR_GUESS}/stream`);
    check("socket", socket.includes("401"), `a WebSocket with no cookie got ${JSON.stringify(socket)}`);
    const wrong = await fetch(`${origin}/sign-in`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=not+the+password", redirect: "manual" });
    check("wrong", wrong.status === 401 && wrong.headers.get("set-cookie") === null, `a wrong password answered ${wrong.status}`);
    const signed = await fetch(`${origin}/sign-in`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD }).toString(), redirect: "manual" });
    const cookie = (signed.headers.get("set-cookie") ?? "").split(";")[0]!;
    if (!check("signed-in", signed.status === 303 && cookie.startsWith("fixed-app_session_"), `signing in answered ${signed.status}, cookie ${JSON.stringify(cookie)}`)) return;
    // The body names another user; the app's resolver answers for the operator the gate verified.
    const first = await action(origin, "notes", "whoami", { cookie }, { userId: "mallory" });
    check("operator", first.output?.userId === "operator", `signed in, the flow ran as ${JSON.stringify(first)}`);
    const socketIn = await upgradeStatus(port, `/api/flows/users/operator/stream`, cookie);
    check("socket-in", socketIn.includes("101"), `a signed-in WebSocket got ${JSON.stringify(socketIn)}`);
    // The Settings screen's restart: exit 75, a new child on the same port. A guarded action: it takes
    // the start secret `start` wrote for this account (FIX-3227), as the page sends it.
    const secret = readFileSync(join(roots.fixed!, ".flow-state", "data", "fixed-app", "start-secret"), "utf8").trim();
    await action(origin, "app-admin-guarded", "restart", { cookie, "x-fsd-start-secret": secret }, {});
    const after = await until(
      () => action(origin, "notes", "whoami", { cookie }).catch(() => ({ status: 0 }) as { status: number; output?: Record<string, unknown> }),
      (answer) => answer.output !== undefined && answer.output.pid !== first.output?.pid,
      { ms: 60_000, every: 500 },
    );
    check("restarted", after.output !== undefined && after.output.pid !== first.output?.pid, `no new pid answered after the restart: ${JSON.stringify(after)} ${server.log().slice(-600)}`);
    check("kept", after.output?.userId === "operator", `after the restart the cookie got ${JSON.stringify(after)}`);
    const still = await action(origin, "notes", "whoami", {}, { userId: OPERATOR_GUESS });
    check("still-gated", still.status === 401, `after the restart the API answered ${still.status} with no cookie`);
    evidence(`page → ${page.headers.get("location")}, API ${api.status}, socket ${socket}; signed in as ${String(first.output?.userId)} (pid ${String(first.output?.pid)}); after exit 75 pid ${String(after.output?.pid)}, cookie kept`);
  })
  .leg("c", "the guard reads the app's resolver: a default-resolver kit app behind the sign-in exits 2 naming the flow; fsdev serve exits 3 on it, and binds a bearer-secret config", async ({ env, roots, hash, host, check, evidence }) => {
    const port = await freePort();
    const ran = await refusal([OPEN, "start", roots.open!, "--host", "0.0.0.0", "--port", String(port), "--no-open"], { ...env, OPEN_APP_PASSWORD_HASH: hash, OPEN_APP_ALLOW_HTTP: "1" }, port);
    check("closed", !ran.bound && !(await portOpen(port)), `open-app bound 0.0.0.0:${port} on the default resolver: ${ran.out.slice(-400)}`);
    check("exit", ran.status === 2, `open-app start exited ${ran.status}, not 2: ${ran.out.slice(-400)}`);
    check("named", ran.out.includes('"notes"') && ran.out.includes("no authentication configured"), `the refusal doesn't name the flow: ${ran.out.slice(-400)}`);
    const fsdevPort = await freePort();
    const fsdevOpen = await refusal([FSDEV, "serve", "--host", "0.0.0.0", "--port", String(fsdevPort)], { ...env, PORT: "" }, fsdevPort, join(HERE, "fixture", "fsdev-open"));
    check("fsdev-exit", fsdevOpen.status === 3 && !fsdevOpen.bound, `fsdev serve on the default resolver exited ${fsdevOpen.status} (bound: ${fsdevOpen.bound}): ${fsdevOpen.out.slice(-400)}`);
    check("fsdev-named", fsdevOpen.out.includes('flow "open"'), `fsdev serve's refusal doesn't name the flow: ${fsdevOpen.out.slice(-400)}`);
    const bearerPort = await freePort();
    const bearer = await host({
      name: "fsdev serve (bearer)",
      command: TSX,
      args: [FSDEV, "serve", "--host", "0.0.0.0", "--port", String(bearerPort)],
      cwd: join(HERE, "fixture", "fsdev-bearer"),
      env: { ...env, GOAL_BEARER_SECRET: BEARER, PORT: "" },
      port: bearerPort,
      ready: "/healthz",
    });
    const without = await action(bearer.origin, "secured", "ping", {});
    const withToken = await action(bearer.origin, "secured", "ping", { authorization: `Bearer ${BEARER}` });
    check("bearer-401", without.status === 401, `fsdev serve answered ${without.status} with no token`);
    check("bearer-200", withToken.status >= 200 && withToken.status < 300 && withToken.output?.ok === true, `fsdev serve answered ${JSON.stringify(withToken)} with the token`);
    evidence(`open-app exit ${ran.status}, port closed; fsdev serve (default resolver) exit ${fsdevOpen.status}; fsdev serve (bearer) ${without.status} without the token, ${withToken.status} with it`);
  })
  .leg("d", "loopbackOnly is gone, and fsdev serve is a runAppHost call with nothing of its own from @flow-state-dev/node", async ({ check, evidence }) => {
    const sources = spawnSync("git", ["grep", "-nE", "loopbackOnly\\??\\s*:", "--", "packages/*/src", "packages/*/cli", "packages/*/server"], { cwd: REPO_ROOT, encoding: "utf8" });
    check("no-option", sources.stdout.trim() === "", `an app or the kit still declares or passes loopbackOnly: ${sources.stdout}`);
    const { createAppCli } = await import("@flow-state-dev/app/host");
    let refused = "";
    try {
      createAppCli({ app: "goal-app", kit: { kitName: "goal-app" } as never, defaultFolder: "~/GoalApp", start: () => undefined as never, loopbackOnly: { hint: "x" } } as never);
    } catch (error) {
      refused = String(error);
    }
    check("refused", refused.includes("loopbackOnly") && refused.includes("GOAL_APP_PASSWORD_HASH"), `createAppCli({ loopbackOnly }) wasn't refused by name: ${JSON.stringify(refused)}`);
    const serve = readFileSync(join(REPO_ROOT, "packages/fsdev/src/commands/serve.ts"), "utf8");
    check("thin", serve.includes("runAppHost(") && !/from\s+["']@flow-state-dev\/node/.test(serve), "fsdev serve doesn't call runAppHost, or imports from @flow-state-dev/node");
    evidence(`no loopbackOnly option under packages/; createAppCli refuses it naming GOAL_APP_PASSWORD_HASH; fsdev serve calls runAppHost(`);
  })
  .run();
