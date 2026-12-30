/**
 * Goal check: `flow-state serve` is the app kit's `start` with its sign-in required, and nothing
 * else: one port, the host's sign-in, no gateway, and the deploy defaults unchanged (FIX-3188).
 *
 * Model-free. Runs the real `flow-state` command on a temp folder `flow-state init --trust` made, in
 * the goal's own home, and reads its exit code, whether its port takes a connection, its HTTP and
 * WebSocket answers, and the TCP ports its process tree listens on (Linux's `/proc`), all from
 * outside the process.
 *
 * Run: pnpm tsx goals/workstation-lab/serves-through-the-host-sign-in/run.mts
 * Controls: GOAL_CONTROL=serve-skips-hash-check, GOAL_CONTROL=gateway-kept (see goal.md)
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { hashPassword } from "@flow-state-dev/node/sign-in";
import { freePort, intentFreeEnv, REPO_ROOT } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const BIN = join(REPO_ROOT, "packages/workstation/bin/flow-state.mjs");
const PASSWORD = "a long enough password";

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

/** `pid` and every process under it (direct children first), from each process's parent in `/proc/<pid>/stat`. */
function processTree(pid: number): number[] {
  const parents = new Map<number, number>();
  for (const entry of readdirSync("/proc").filter((e) => /^\d+$/.test(e))) {
    try {
      // The parent pid is the 4th field, after the command name in parentheses.
      parents.set(Number(entry), Number(readFileSync(`/proc/${entry}/stat`, "utf8").replace(/^.*\) /s, "").split(" ")[1]));
    } catch {
      // Gone already.
    }
  }
  const tree = [pid];
  for (let i = 0; i < tree.length; i++) for (const [child, parent] of parents) if (parent === tree[i]) tree.push(child);
  return tree;
}

/** The TCP ports the processes in `pids` listen on: their socket inodes matched to `/proc/net/tcp{,6}`'s LISTEN rows. */
function listeningPorts(pids: readonly number[]): number[] {
  const inodes = new Set<string>();
  for (const pid of pids) {
    let fds: string[] = [];
    try {
      fds = readdirSync(`/proc/${pid}/fd`);
    } catch {
      continue;
    }
    for (const fd of fds) {
      try {
        const link = readlinkSync(`/proc/${pid}/fd/${fd}`);
        const inode = /^socket:\[(\d+)\]$/.exec(link)?.[1];
        if (inode !== undefined) inodes.add(inode);
      } catch {
        // Closed meanwhile.
      }
    }
  }
  const ports = new Set<number>();
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    if (!existsSync(table)) continue;
    for (const row of readFileSync(table, "utf8").trim().split("\n").slice(1)) {
      const cols = row.trim().split(/\s+/);
      // cols[1] local address:port (hex), cols[3] state (0A = LISTEN), cols[9] inode.
      if (cols[3] === "0A" && inodes.has(cols[9]!)) ports.add(parseInt(cols[1]!.split(":")[1]!, 16));
    }
  }
  return [...ports].sort((a, b) => a - b);
}

await goal("workstation-lab › serves through the host sign-in", { model: "n/a", issue: "FIX-3188" })
  // serve hands the folder to `start` without its own hash check: on loopback the host starts with no sign-in.
  .control("serve-skips-hash-check", {
    patches: [{ module: "packages/workstation/cli/bin.ts", from: "if \\(!startedWith\\[HASH_VARIABLE\\]\\) throw", to: "if (false) throw" }],
    mustFail: ["a:closed"],
    alsoRed: ["a:exit", "a:named"],
    legs: ["a"],
  })
  // The gateway kept: a loopback proxy left in front of the server, a second listening port.
  .control("gateway-kept", {
    patches: [
      {
        module: "packages/workstation/cli/bin.ts",
        from: "  return cli\\.run\\(process\\.argv\\);\\n\\}",
        to: '  return import("node:net").then(({ createServer, connect }) => { createServer((s) => { const up = connect(Number(process.argv[5]), "127.0.0.1"); s.pipe(up).pipe(s); s.on("error", () => up.destroy()); up.on("error", () => s.destroy()); }).listen(0, "127.0.0.1"); return cli.run(process.argv); });\n}',
      },
    ],
    mustFail: ["d:one-port"],
    legs: ["d"],
  })
  .setup(async ({ scratch }) => {
    const home = join(scratch, "home");
    mkdirSync(home, { recursive: true });
    // The goal's home, and no Workstation variable from the shell.
    const env = intentFreeEnv(process.env, { HOME: home, NO_COLOR: "1" });
    for (const name of Object.keys(env)) if (/^(WORKSTATION_|FSDEV_)/.test(name)) delete env[name];
    const root = join(scratch, "work", "team");
    mkdirSync(root, { recursive: true });
    execFileSync("git", ["init", "-q", root]);
    const init = spawnSync(process.execPath, [BIN, "init", root, "--trust"], { cwd: scratch, env, encoding: "utf8", timeout: 120_000 });
    if (init.status !== 0) throw new Error(`flow-state init failed: ${init.stdout}${init.stderr}`);
    // Who the page acts as is the person's own setting.
    mkdirSync(join(home, ".flow-state"), { recursive: true });
    writeFileSync(join(home, ".flow-state", "settings.json"), `${JSON.stringify({ workstation: { user: "u_goal" } })}\n`);
    return { env, root, hash: hashPassword(PASSWORD) };
  })
  .leg("a", "no hash: serve --host 127.0.0.1 exits 2 naming flow-state hash-password, and the port refuses a connect", async ({ env, root, check, evidence }) => {
    const port = await freePort();
    const child = spawn(process.execPath, [BIN, "serve", root, "--host", "127.0.0.1", "--port", String(port)], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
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
    for (const deadline = Date.now() + 60_000; !exited && Date.now() < deadline; ) {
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
    check("closed", !bound && !(await portOpen(port)), `serve bound 127.0.0.1:${port} with no hash: ${out.slice(-400)}`);
    check("exit", status === 2, `serve exited ${status}, not 2: ${out.slice(-400)}`);
    check("named", out.includes("WORKSTATION_PASSWORD_HASH isn't set") && out.includes("flow-state hash-password"), `the refusal doesn't name the variable and the command: ${out.slice(-400)}`);
    evidence(`exit ${status}, port ${port} closed`);
  })
  .leg("b", "hash set: a page goes to /sign-in, the API and a WebSocket get 401; signed in, the page carries the sign-in meta and the API answers 200", async ({ env, root, hash, host, check, evidence }) => {
    const port = await freePort();
    const server = await host({
      name: "flow-state serve",
      command: process.execPath,
      args: [BIN, "serve", root, "--host", "127.0.0.1", "--port", String(port)],
      cwd: root,
      env: { ...env, WORKSTATION_PASSWORD_HASH: hash },
      port,
      ready: "/healthz",
    });
    const origin = server.origin;
    const page = await fetch(`${origin}/`, { headers: { accept: "text/html" }, redirect: "manual" });
    check("page", page.status === 302 && (page.headers.get("location") ?? "").startsWith("/sign-in"), `a page load answered ${page.status} → ${page.headers.get("location")}`);
    const api = await fetch(`${origin}/api/flows`);
    check("api", api.status === 401, `api/flows answered ${api.status} with no cookie`);
    const socket = await upgradeStatus(port, "/api/flows/users/u_goal/stream");
    check("socket", socket.includes("401"), `a WebSocket with no cookie got ${JSON.stringify(socket)}`);
    const signed = await fetch(`${origin}/sign-in`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }).toString(), redirect: "manual" });
    const cookie = (signed.headers.get("set-cookie") ?? "").split(";")[0]!;
    if (!check("signed-in", signed.status === 303 && cookie.startsWith("workstation_session_"), `signing in answered ${signed.status}, cookie ${JSON.stringify(cookie)}`)) return;
    const inPage = await fetch(`${origin}/`, { headers: { accept: "text/html", cookie } });
    const html = await inPage.text();
    check("meta", inPage.status === 200 && html.includes('name="workstation-sign-in"'), `signed in, the page answered ${inPage.status}${html.includes("workstation-sign-in") ? "" : " with no sign-in meta"}`);
    const inApi = await fetch(`${origin}/api/flows`, { headers: { cookie } });
    check("api-in", inApi.status === 200, `signed in, api/flows answered ${inApi.status}`);
    evidence(`page → ${page.headers.get("location")}, API ${api.status}, socket ${socket}; signed in: page ${inPage.status} with the meta, API ${inApi.status}`);
  })
  .leg("c", "a Settings restart (exit 75) keeps the session: a new server answers the same cookie with 200", async ({ env, root, hash, host, check, evidence, until }) => {
    const port = await freePort();
    const server = await host({
      name: "flow-state serve (restart)",
      command: process.execPath,
      args: [BIN, "serve", root, "--host", "127.0.0.1", "--port", String(port)],
      cwd: root,
      env: { ...env, WORKSTATION_PASSWORD_HASH: hash },
      port,
      ready: "/healthz",
    });
    const origin = server.origin;
    const signed = await fetch(`${origin}/sign-in`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }).toString(), redirect: "manual" });
    const cookie = (signed.headers.get("set-cookie") ?? "").split(";")[0]!;
    // The server is the restart parent's one direct child: `serve` itself is the parent.
    const servers = () => readdirSync("/proc").filter((e) => /^\d+$/.test(e)).map(Number).filter((pid) => {
      try {
        return Number(readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /s, "").split(" ")[1]) === server.child.pid;
      } catch {
        return false;
      }
    });
    const before = servers();
    const sessionId = `goal-${Date.now()}`;
    // A guarded action: it takes the start secret `start` wrote for this account (FIX-3227), as the page sends it.
    const secret = readFileSync(join(root, ".flow-state", "data", "workstation", "start-secret"), "utf8").trim();
    const restart = await fetch(`${origin}/api/flows/app-admin-guarded/${sessionId}/actions/restart`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie, "x-fsd-start-secret": secret },
      body: JSON.stringify({ input: {}, sessionId }),
    });
    check("asked", restart.ok, `the admin restart answered ${restart.status}: ${(await restart.text()).slice(0, 300)}`);
    // A new server: serve's child replaced, answering the same cookie.
    const after = await until(
      async () => {
        const now = servers();
        const fresh = before.some((pid) => now.includes(pid)) ? [] : now;
        const answer = await fetch(`${origin}/api/flows`, { headers: { cookie } }).then((r) => r.status, () => 0);
        return { fresh, answer };
      },
      (seen) => seen.fresh.length > 0 && seen.answer === 200,
      { ms: 90_000, every: 500 },
    );
    check("restarted", after.fresh.length > 0, `serve's server ${before.join(",")} wasn't replaced after the restart: ${server.log().slice(-600)}`);
    check("kept", after.answer === 200, `after the restart the same cookie got ${after.answer}`);
    const without = await fetch(`${origin}/api/flows`);
    check("still-gated", without.status === 401, `after the restart the API answered ${without.status} with no cookie`);
    evidence(`restart ${restart.status}; server pid ${before.join(",")} → ${after.fresh.join(",")}; same cookie ${after.answer}, none ${without.status}`);
  })
  .leg("d", "the serving process tree listens on one TCP port, and the cookie is named after the folder", async ({ env, root, hash, host, check, evidence }) => {
    if (!check("proc", existsSync("/proc/net/tcp"), "this check reads Linux's /proc; it can't run here")) return;
    const port = await freePort();
    const server = await host({
      name: "flow-state serve (ports)",
      command: process.execPath,
      args: [BIN, "serve", root, "--host", "127.0.0.1", "--port", String(port)],
      cwd: root,
      env: { ...env, WORKSTATION_PASSWORD_HASH: hash },
      port,
      ready: "/healthz",
    });
    const ports = listeningPorts(processTree(server.child.pid!));
    check("one-port", ports.length === 1 && ports[0] === port, `the process tree listens on ${JSON.stringify(ports)}, not only ${port}`);
    const signed = await fetch(`${server.origin}/sign-in`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD, next: "/" }).toString(), redirect: "manual" });
    const name = (signed.headers.get("set-cookie") ?? "").split("=")[0];
    const expected = `workstation_session_${createHash("sha256").update(root).digest("hex").slice(0, 12)}`;
    check("cookie", name === expected, `the cookie is ${JSON.stringify(name)}, not ${expected}`);
    evidence(`listening ${JSON.stringify(ports)}; cookie ${name}`);
  })
  .leg("e", "Workstation's serve tests pass, and FIX-3169's goal with its serve leg (f)", async ({ check, evidence }) => {
    const tests = spawnSync("pnpm", ["exec", "vitest", "run", "test/app-folder/serve-command.test.ts"], { cwd: join(REPO_ROOT, "packages/workstation"), encoding: "utf8", timeout: 600_000 });
    const summary = /Tests\s+[^\n]*/.exec(tests.stdout + tests.stderr)?.[0] ?? "no summary";
    check("serve-tests", tests.status === 0, `serve-command.test.ts exited ${tests.status}: ${summary} ${(tests.stdout + tests.stderr).slice(-600)}`);
    // Its own goal, run whole: it has no leg filter, and leg f reads what its earlier legs made.
    const folder = spawnSync("pnpm", ["tsx", "goals/workstation-lab/runs-from-its-folder/run.mts"], { cwd: REPO_ROOT, encoding: "utf8", timeout: 900_000, env: { ...process.env, GOAL_CONTROL: "" } });
    const verdict = /^(PASS|FAIL|CAN'T TELL)[^\n]*/m.exec(folder.stdout + folder.stderr)?.[0] ?? "no verdict";
    check("folder-goal", folder.status === 0 && /f: serve exited 2/.test(verdict), `runs-from-its-folder exited ${folder.status}: ${verdict.slice(0, 600)}`);
    evidence(`serve-command.test.ts: ${summary}; runs-from-its-folder: ${/f: serve exited \d+/.exec(verdict)?.[0] ?? verdict.slice(0, 80)}`);
  })
  .run();
