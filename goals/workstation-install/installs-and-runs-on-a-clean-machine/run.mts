/**
 * Goal check: Workstation, packed from this checkout the way npm would publish it, installs and runs on
 * a machine that has never seen this repository: by npm, its Settings screen, as a server (the
 * Docker image, and install.sh under systemd), on your own team's folder, and on this repository's
 * own root. See goal.md for the contract.
 *
 * Run: pnpm tsx goals/workstation-install/installs-and-runs-on-a-clean-machine/run.mts
 *      GOAL_TARBALLS=<dir of .tgz> reuses a pack (`node packages/workstation/scripts/pack-install.mjs <dir>` → <dir>/tarballs).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, viewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { freePort, REPO_ROOT, repoPath, sleep, waitFor } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { ask as askWorker, assistantText } from "../../lib/workstation-turn.mts";
import { baseImage, buildImage, docker, dockerAnswers, Machine, removeRunArtifacts, RUN_LABEL, type Ran } from "./machine.mts";
import { startStubModel, stubAnswer } from "./stub-model.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
/** Who the served page acts as, read from the page itself once a server answers (`pageUser`): never a name the goal knows. */
let USER = "";
/** The person's home on the clean machine, and the team folder `init` makes there. */
const HOME = "/home/node";
const TEAM = `${HOME}/my-team`;
/** The starter team, as the roster names it. */
const STARTER = ["teammates.chief-of-staff", "teammates.claude-code", "teammates.codex", "teammates.cursor", "teammates.researcher", "teammates.writer"];
const LEAD = "teammates.chief-of-staff";
/** The worker the "your own team" leg adds, where FIX-3207's spec puts a folder's own workers. */
const ADDED = "teammates.proofreader";
const ADDED_DIR = `${TEAM}/.flow-state/workforce/teams/teammates/workers/proofreader`;
/** The model Workstation answers on with none set, and the one the Settings leg changes it to. */
const DEFAULT_MODEL = "gpt-6-luna";
const CHANGED_MODEL = "stub-settings-b";
const KEY_A = "sk-goal-person-a";
const KEY_B = "sk-goal-settings-b";
const CHECK_SERVER = repoPath("packages", "workstation", "scripts", "check-server.mjs");

/** The packed release: `GOAL_TARBALLS`, or packed now (built first) under `scratch`. */
function tarballs(scratch: string, say: (line: string) => void): string {
  const given = process.env.GOAL_TARBALLS;
  if (given) return given;
  const dest = join(scratch, "pack");
  say("packing @flow-state-dev/workstation and the packages it needs (pnpm pack, after a build)");
  execFileSync(process.execPath, [repoPath("packages", "workstation", "scripts", "pack-install.mjs"), dest], { cwd: REPO_ROOT, stdio: "inherit" });
  return join(dest, "tarballs");
}

/** The user the page `origin` serves names itself as, the way its script reads it; `""` when it names none. */
async function pageUser(origin: string): Promise<string> {
  const html = await (await fetch(`${origin}/`)).text();
  const config = /window\.__FSD_DEVTOOL_CONFIG__ = (\{.*?\});<\/script>/.exec(html)?.[1];
  return config === undefined ? "" : ((JSON.parse(config) as { userId?: string }).userId ?? "");
}

/** Whether the server at `origin` takes its caller to be `user`: a per-user read answers 200, and 403 for anyone else. */
const servesAs = (origin: string, user: string) => fetch(`${origin}/api/flows/users/${encodeURIComponent(user)}/interrupted-requests`).then((r) => r.status);

const answers = (origin: string) => waitFor(() => fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok || undefined), 2_000);

/**
 * Run one admin action as the page does, with the start secret `start` wrote for this account in the
 * app's data root: its output, or a throw saying why it failed.
 */
async function action(origin: string, secret: string, name: string, input: Record<string, unknown> = {}, flow = "app-admin"): Promise<unknown> {
  const fetcher: typeof fetch = (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-fsd-start-secret", secret);
    return fetch(url, { ...init, headers });
  };
  const done = await (await createClient({ userId: USER, baseUrl: origin, fetcher }).flow(flow).send(name, input, { sessionId: oneOffSessionId() })).result({ timeoutMs: 30_000 });
  if (done.status !== "completed") throw new Error(`${name}: ${done.status} ${JSON.stringify(done.error ?? null).slice(0, 600)}`);
  return done.output;
}

/** The Settings screen's restart: the guarded admin action. */
const restart = (origin: string, secret: string) => action(origin, secret, "restart", {}, "app-admin-guarded");

type SettingsView = { app: { folder: unknown; user: unknown } | null; changed: boolean; lastFailure: { message: string; rolledBack?: { file: string; settings: string[] | null }[] } | null };
/** The Settings screen's settings view. */
const settingsView = async (origin: string) => (((await createClient({ userId: USER, baseUrl: origin }).view(viewRef("app-admin", "settings"), {})) as { value?: SettingsView }).value);

/** The roster's worker ids. */
const roster = async (origin: string) => (await createWorkforceClient(createClient({ userId: USER, baseUrl: origin })).roster()).map((entry) => (entry as { id: string }).id);

/** Say `line` to the lead and wait for its turn to end: the assistant text the conversation then holds after it. */
const ask = (origin: string, line: string) => askWorker(origin, line, { userId: USER, worker: LEAD });

/** Everything the lead's conversation has said so far. */
async function leadSaid(origin: string): Promise<string> {
  const fsd = createClient({ userId: USER, baseUrl: origin });
  const session = await createWorkforceClient(fsd).findWorkerSession({ worker: LEAD });
  return session === undefined ? "" : assistantText(fsd, session.id);
}

/** `node scripts/check-server.mjs`: signed out nothing passes, the password signs in, the page and the API answer. */
function checkServer(url: string, password: string): Ran {
  const ran = spawnSync(process.execPath, [CHECK_SERVER, url, password], { encoding: "utf8", timeout: 240_000 });
  return { status: ran.status, out: `${ran.stdout}${ran.stderr}` };
}

const tail = (text: string, n = 600) => text.trim().slice(-n).replace(/\s+/g, " ");

await goal("workstation-install › it installs and runs on a clean machine", { model: "n/a (scripted model)", issue: "FIX-3162" })
  .setup(async ({ scratch, defer, say }) => {
    if (!dockerAnswers()) throw new Error("blocked: no Docker daemon answers; every leg runs on a clean container");
    const dir = tarballs(scratch, say);
    const packed = readdirSync(dir).filter((f) => f.endsWith(".tgz")).sort();
    if (!packed.some((f) => f.startsWith("flow-state-dev-workstation-"))) throw new Error(`setup: no Workstation tarball in ${dir}`);
    defer(removeRunArtifacts);
    const stub = await startStubModel();
    defer(stub.close);
    // `npx @flow-state-dev/workstation`, with this checkout's packages in place of npm's: each tarball a `--package`.
    const npx = `npx --yes ${packed.map((f) => `-p /tarballs/${f}`).join(" ")} workstation`;
    say("starting the clean machine (node:24-bookworm, the tarballs only)");
    const machine = Machine.start({ image: baseImage("node:24-bookworm", scratch), tarballs: dir });
    // The model endpoint, as a launch variable: the scripted model stands in for OpenAI's.
    const launch = { OPENAI_BASE_URL: stub.base, NO_COLOR: "1" };
    /** The served Workstation the legs share. */
    const server = { origin: "", stop: async () => {}, log: () => "" };
    /** `flow-state start` in `cwd`, on a free port: resolves once it answers, or with its log once it exits. */
    const start = async (cwd: string): Promise<{ origin?: string; log: () => string }> => {
      const port = await freePort();
      const origin = `http://127.0.0.1:${port}`;
      const run = machine.spawn(`exec ${npx} start --port ${port} --no-open`, { cwd, env: launch });
      const up = await waitFor(async () => (run.exited() !== null ? "exited" : (await answers(origin)) ? "up" : undefined), 240_000);
      const stop = async () => {
        machine.run("pkill -TERM -f 'flow-state start' || true", { user: "root" });
        for (let i = 0; i < 60 && run.exited() === null; i++) await sleep(500);
      };
      if (up !== "up") {
        await stop();
        return { log: run.log };
      }
      Object.assign(server, { origin, stop, log: run.log });
      USER = await pageUser(origin);
      return { origin, log: run.log };
    };
    defer(() => server.stop());
    return { dir, packed, stub, npx, machine, launch, server, start };
  })

  .leg("a", "npm: `npx @flow-state-dev/workstation init my-team`, then `flow-state start` in it, opens a working Workstation with the starter team", async ({ machine, npx, stub, start, check, includes, over, evidence, say }) => {
    say("npx … flow-state init my-team --trust (npm installs the tarballs and the registry's dependencies)");
    const init = machine.run(`${npx} init my-team --trust`, { timeout: 900_000 });
    if (!check("init", init.status === 0, `init exited ${init.status}: ${tail(init.out)}`)) return;
    const made = machine.run(`test -f ${TEAM}/.flow-state/settings.json && test -d ${TEAM}/.git && git -C ${TEAM} log --oneline -1`);
    check("folder", made.status === 0, `init left no .flow-state/settings.json or no repository in ${TEAM}: ${tail(made.out)}`);
    // The command npx runs is the built one: a tarball that shipped `cli/bin.ts` would run source through tsx.
    const shipped = machine.run(`p=$(dirname $(dirname $(readlink -f $(find ${HOME}/.npm/_npx -path '*/.bin/flow-state' | head -1)))); test -f "$p/dist/cli/bin.js" && test ! -e "$p/cli/bin.ts" && echo "$p"`);
    check("built", shipped.status === 0, `the installed package has no dist/cli/bin.js, or ships cli/bin.ts: ${tail(shipped.out)}`);
    // The person's key, where Workstation keeps keys: the team folder's .flow-state/.env (keys are per install).
    machine.run(`printf 'OPENAI_API_KEY=${KEY_A}\\n' > ${TEAM}/.flow-state/.env && chmod 600 ${TEAM}/.flow-state/.env`);
    const served = await start(TEAM);
    if (!check("start", served.origin !== undefined, `flow-state start in ${TEAM} never answered: ${tail(served.log(), 1500)}`)) return;
    const origin = served.origin!;
    includes("banner", served.log(), `Folder: ${TEAM}`, "start's banner");
    const page = await fetch(`${origin}/`);
    const html = await page.text();
    const script = /<script[^>]*\ssrc="([^"]+\.js)"/.exec(html)?.[1];
    const asset = script === undefined ? undefined : await fetch(new URL(script, origin));
    check("page", page.ok && asset?.ok === true, `/ answered ${page.status}, its script ${script ?? "(none)"} ${asset?.status ?? "-"}`);
    // Every later call acts as the user the page names (FIX-3245), so a page that names someone else fails here.
    if (!check("page-user", USER !== "", "the served page names no user, so it calls as the DevTool's default one")) return;
    const own = await servesAs(origin, USER);
    check("user-served", own === 200, `the server answered ${own} to "${USER}", the user its own page names`);
    const ids = over("roster", await roster(origin));
    for (const id of STARTER) check("starter-team", ids.includes(id), `the roster has no ${id}: ${ids.join(", ")}`);
    const before = stub.calls.length;
    const reply = await ask(origin, "Hello. Who is on the team?");
    const calls = over("model calls", stub.calls.slice(before));
    check("answers", reply.includes(stubAnswer(DEFAULT_MODEL)), `the lead's reply isn't the scripted model's: ${JSON.stringify(reply.slice(0, 300))}`);
    check("key", calls.every((c) => c.key === KEY_A && c.model === DEFAULT_MODEL), `the turn's model calls: ${JSON.stringify(calls)}`);
    evidence(`npx init + start on node 24 with ${shipped.out.trim()}, ${ids.length} on the roster, the lead answered on ${DEFAULT_MODEL} with the person's key (${calls.length} call(s))`);
  })

  .leg("b", "Settings: a model and a key changed on the Settings screen hold after its restart; a bad change falls back to the last good settings and says what failed", async ({ server, stub, machine, check, equal, includes, over, evidence, say }) => {
    const origin = server.origin;
    if (!check("served", origin !== "", "leg a left no server")) return;
    const secret = machine.run(`cat ${TEAM}/.flow-state/data/workstation/start-secret`).out.trim();
    // Another account on this machine reaches the port and not the file: its save and its key are refused.
    const stranger = await fetch(`${origin}/api/flows/app-admin-keys`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ keys: { OPENAI_API_KEY: "sk-stranger" } }) });
    check("needs-secret", stranger.status === 401, `a key sent without the start secret answered ${stranger.status}`);
    // The screen refuses a value its schema doesn't take, and says which.
    const refused = await action(origin, secret, "saveSettings", { scope: "folder", value: { runTimeoutMs: -5 } }).then(() => "", (e) => String(e));
    check("refused", /runTimeoutMs/.test(refused), `the screen saved a negative runTimeoutMs, or its refusal didn't name it: ${refused.slice(0, 300)}`);
    await action(origin, secret, "saveSettings", { scope: "folder", value: { model: `openai/${CHANGED_MODEL}` } });
    const keyPut = await fetch(`${origin}/api/flows/app-admin-keys`, { method: "POST", headers: { "content-type": "application/json", origin, "x-fsd-start-secret": secret }, body: JSON.stringify({ keys: { OPENAI_API_KEY: KEY_B } }) });
    check("key-saved", keyPut.ok, `the keys route answered ${keyPut.status}: ${tail(await keyPut.text())}`);
    const waiting = await settingsView(origin);
    check("waits", waiting?.changed === true, `after the saves the screen didn't say a restart applies them: ${JSON.stringify(waiting)}`);
    say("restart from the screen");
    await restart(origin, secret);
    const after = await waitFor(async () => {
      const view = await settingsView(origin);
      return view?.changed === false ? view : undefined;
    }, 180_000);
    if (!check("restarted", after !== undefined, `no server with the saved settings answered after the restart: ${tail(server.log(), 1500)}`)) return;
    const before = stub.calls.length;
    const reply = await ask(origin, "Say hello again.");
    const calls = over("model calls after the change", stub.calls.slice(before));
    check("model-holds", reply.includes(stubAnswer(CHANGED_MODEL)) && calls.every((c) => c.model === CHANGED_MODEL), `after the restart the turn ran on ${JSON.stringify(calls.map((c) => c.model))}`);
    check("key-holds", calls.every((c) => c.key === KEY_B), `after the restart the turn sent ${JSON.stringify(calls.map((c) => c.key))}`);
    const files = machine.run(`cat ${TEAM}/.flow-state/settings.json; echo; grep -c '^OPENAI_API_KEY=${KEY_B}$' ${TEAM}/.flow-state/.env`);
    includes("files", files.out, `openai/${CHANGED_MODEL}`, "the folder's settings.json");

    // A change that won't start: written by hand, as a person edits the file, then the screen's restart.
    const good = machine.run(`cat ${TEAM}/.flow-state/settings.json`).out;
    machine.run(`node -e 'const f=process.argv[1],s=JSON.parse(require("fs").readFileSync(f,"utf8"));s.workstation.runTimeoutMs=-5;require("fs").writeFileSync(f,JSON.stringify(s,null,2)+"\\n")' ${TEAM}/.flow-state/settings.json`);
    say("a bad settings file, then the screen's restart");
    await restart(origin, secret);
    const fellBack = await waitFor(async () => {
      const view = await settingsView(origin);
      return view?.lastFailure ? view : undefined;
    }, 180_000);
    if (!check("fell-back", fellBack !== undefined, `no server answered with a recorded failure after the bad restart: ${tail(server.log(), 1500)}`)) return;
    equal("put-back", machine.run(`cat ${TEAM}/.flow-state/settings.json`).out, good, "settings.json after the failed restart");
    check("says-what", /runTimeoutMs/.test(fellBack!.lastFailure!.message), `the screen's failure doesn't name the setting: ${fellBack!.lastFailure!.message}`);
    check("names-file", (fellBack!.lastFailure!.rolledBack ?? []).some((r) => r.file.endsWith("settings.json")), `the screen doesn't say which file was put back: ${JSON.stringify(fellBack!.lastFailure)}`);
    const still = stub.calls.length;
    const again = await ask(origin, "One more time.");
    const afterFallBack = over("model calls after the fall-back", stub.calls.slice(still));
    check("still-answers", again.includes(stubAnswer(CHANGED_MODEL)) && afterFallBack.every((c) => c.model === CHANGED_MODEL), `after the fall-back the turn ran on ${JSON.stringify(afterFallBack.map((c) => c.model))}`);
    evidence(`model ${CHANGED_MODEL} and key held after the screen's restart; a bad file fell back ("${fellBack!.lastFailure!.message.slice(0, 120)}")`);
  })

  .leg("d", "your own team: the folder's .flow-state/ holds the settings and data, and a worker added there shows up after a restart", async ({ server, machine, start, check, includes, evidence, say }) => {
    if (!check("served", server.origin !== "", "leg a left no server")) return;
    const said = await leadSaid(server.origin);
    const inFolder = machine.run(`test -f ${TEAM}/.flow-state/data/workstation/workstation.sqlite`);
    check("data-in-folder", inFolder.status === 0, `no store at ${TEAM}/.flow-state/data/workstation/workstation.sqlite`);
    const elsewhere = machine.run(`find ${HOME} -name '*.sqlite' -not -path '${TEAM}/*' -not -path '${HOME}/.npm/*'`).out.trim();
    check("no-data-elsewhere", elsewhere === "", `a store outside the folder: ${tail(elsewhere)}`);
    // A worker of the folder's own, then a restart.
    machine.run(`mkdir -p ${ADDED_DIR}`);
    const copied = docker(["cp", join(HERE, "fixtures", "proofreader", "WORKER.md"), `${machine.name}:${ADDED_DIR}/WORKER.md`]);
    machine.run(`chown -R node: ${TEAM}/.flow-state/workforce`, { user: "root" });
    if (!check("worker-file", copied.status === 0, `docker cp: ${tail(copied.out)}`)) return;
    say("stop, then start again");
    await server.stop();
    const again = await start(TEAM);
    if (!check("restart", again.origin !== undefined, `flow-state start didn't answer again: ${tail(again.log(), 1500)}`)) return;
    // The conversation is in the folder's store, so it is still there.
    check("kept", said !== "" && (await leadSaid(again.origin!)).startsWith(said), "the lead's conversation didn't survive the restart");
    const ids = await roster(again.origin!);
    check("worker-shows", ids.includes(ADDED), `after the restart the roster has no ${ADDED} (blocked by FIX-3207): ${ids.join(", ")}`);
    evidence(`the store is under ${TEAM}/.flow-state/data/workstation and the conversation survived the restart; roster after adding proofreader: ${ids.length} workers`);
  })

  .leg("c", "server: off loopback `serve` refuses no password and plain HTTP unless allowed; the Docker image and install.sh + systemd each serve it behind the sign-in", async ({ machine, npx, dir, scratch, server: team, check, includes, evidence, say }) => {
    // One server on the folder at a time: `serve` opens the same store.
    await team.stop();
    // `start` with no password hash binds loopback only.
    const wide = machine.run(`${npx} start ${TEAM} --host 0.0.0.0 --port ${await freePort()} --no-open`, { timeout: 120_000 });
    check("start-loopback", wide.status !== 0 && /WORKSTATION_PASSWORD_HASH[\s\S]*loopback only/.test(wide.out), `start --host 0.0.0.0 exited ${wide.status}: ${tail(wide.out)}`);
    const port = await freePort();
    const serveCmd = `${npx} serve ${TEAM} --host 0.0.0.0 --port ${port}`;
    const noPassword = machine.run(serveCmd, { timeout: 120_000 });
    check("no-password", noPassword.status === 2 && /WORKSTATION_PASSWORD_HASH/.test(noPassword.out), `serve with no password exited ${noPassword.status}: ${tail(noPassword.out)}`);
    const password = "goal-password-0123";
    const hashed = machine.run(`${npx} hash-password`, { input: `${password}\n` });
    const hash = /scrypt:\S+/.exec(hashed.out)?.[0] ?? "";
    if (!check("hash", hashed.status === 0 && hash !== "", `hash-password: ${tail(hashed.out)}`)) return;
    const plain = machine.run(serveCmd, { env: { WORKSTATION_PASSWORD_HASH: hash }, timeout: 120_000 });
    check("no-plain-http", plain.status === 2 && /WORKSTATION_ALLOW_HTTP/.test(plain.out) && /WORKSTATION_SECURE_COOKIE/.test(plain.out), `serve with a password over plain HTTP exited ${plain.status}: ${tail(plain.out)}`);
    const serving = machine.spawn(`exec ${serveCmd}`, { env: { WORKSTATION_PASSWORD_HASH: hash, WORKSTATION_ALLOW_HTTP: "1" } });
    const served = checkServer(`http://127.0.0.1:${port}/`, password);
    check("serve", served.status === 0, `serve with WORKSTATION_ALLOW_HTTP=1: ${tail(served.out)} · ${tail(serving.log())}`);
    machine.run("pkill -TERM -f 'flow-state serve' || true", { user: "root" });

    // The Docker image, from the packed package's own deploy/ and the tarballs.
    const context = join(scratch, "image");
    mkdirSync(context, { recursive: true });
    execFileSync("tar", ["-xzf", join(dir, readdirSync(dir).find((f) => f.startsWith("flow-state-dev-workstation-"))!), "-C", context]);
    const deploy = join(context, "package", "deploy");
    cpSync(dir, join(deploy, "tarballs"), { recursive: true });
    say("docker build the image (deploy/Dockerfile from the tarball)");
    const tag = `${RUN_LABEL}-image`;
    const built = buildImage(deploy, tag, ["node:24-bookworm-slim"], scratch);
    if (check("image-builds", built.status === 0, `docker build: ${tail(built.out, 1500)}`)) {
      const refuses = docker(["run", "--name", `${RUN_LABEL}-refuses`, "--label", RUN_LABEL, "--network", "host", "-e", `PORT=${await freePort()}`, tag], 300_000);
      check("image-refuses-plain", refuses.status !== 0 && /WORKSTATION_ALLOW_HTTP/.test(refuses.out), `the image with neither HTTPS nor plain HTTP chosen exited ${refuses.status}: ${tail(refuses.out)}`);
      const imagePort = await freePort();
      const run = docker(["run", "-d", "--name", `${RUN_LABEL}-serves`, "--label", RUN_LABEL, "-p", `${imagePort}:8080`, "-e", "WORKSTATION_ALLOW_HTTP=1", tag]);
      let logs = "";
      for (let i = 0; i < 120 && !/made a sign-in password/.test(logs); i++, await sleep(1_000)) logs = docker(["logs", `${RUN_LABEL}-serves`]).out;
      const imagePassword = /made a sign-in password[^\n]*\n\s*(\S+)/.exec(logs)?.[1];
      if (check("image-password", run.status === 0 && imagePassword !== undefined, `the image printed no password: ${tail(logs || run.out)}`)) {
        const fromImage = checkServer(`http://127.0.0.1:${imagePort}/`, imagePassword!);
        check("image-serves", fromImage.status === 0, `${tail(fromImage.out)} · ${tail(docker(["logs", `${RUN_LABEL}-serves`]).out)}`);
      }
    }

    // install.sh under systemd, on a plain Linux server with Node 24.
    say("install.sh on a systemd machine");
    const sysImage = `${RUN_LABEL}-systemd`;
    const sysBuilt = buildImage(join(HERE, "fixtures"), sysImage, ["node:24-bookworm"], scratch, join(HERE, "fixtures", "systemd.Dockerfile"));
    if (!check("systemd-machine", sysBuilt.status === 0, `the systemd machine's image: ${tail(sysBuilt.out, 1500)}`)) return;
    const server = Machine.start({ image: sysImage, tarballs: dir, args: ["--privileged"], command: [] });
    await waitFor(async () => (server.run("systemctl is-system-running", { user: "root" }).out.match(/running|degraded/) ? true : undefined), 60_000);
    const installSh = join(deploy, "install.sh");
    docker(["cp", installSh, `${server.name}:/root/install.sh`]);
    const sysPort = await freePort();
    const installed = server.run(`bash /root/install.sh --port ${sysPort} --from /tarballs`, { user: "root", timeout: 1_200_000 });
    if (!check("install-sh", installed.status === 0, `install.sh exited ${installed.status}: ${tail(installed.out, 1500)}`)) return;
    includes("install-waits", installed.out, "installed but not started", "install.sh's output with no HTTPS or plain-HTTP choice");
    const waiting = server.run("systemctl is-active workstation; stat -c '%U %a' /etc/workstation/serve.env", { user: "root" });
    check("not-started", /^inactive|^activating/m.test(waiting.out) && /root 600/.test(waiting.out), `before a choice: ${tail(waiting.out)}`);
    const lint = server.run("systemd-analyze verify /etc/systemd/system/workstation.service", { user: "root" });
    check("unit-lint", lint.status === 0, `systemd-analyze verify: ${tail(lint.out)}`);
    server.run("echo WORKSTATION_ALLOW_HTTP=1 >> /etc/workstation/serve.env && systemctl restart workstation", { user: "root" });
    const sysPassword = /^ {2}Sign-in password: (\S+)/m.exec(installed.out)?.[1];
    if (!check("install-password", sysPassword !== undefined, `install.sh printed no password: ${tail(installed.out)}`)) return;
    const fromService = checkServer(`http://127.0.0.1:${sysPort}/`, sysPassword!);
    check("service-serves", fromService.status === 0, `${tail(fromService.out)} · ${tail(server.run("journalctl -u workstation --no-pager | tail -40", { user: "root" }).out)}`);
    check("no-password-kept", server.run(`grep -rq '${sysPassword}' /etc/workstation /var/lib/workstation/app`, { user: "root" }).status === 1, "the password is written down in plain text");
    evidence(`serve refused no password and plain HTTP off loopback, then served; the image and the systemd service each signed in and served`);
  })

  .leg("e", "this repository: `flow-state start` at its root runs Workstation on it from its own .flow-state/", async ({ dir, scratch, npx, launch, check, includes, evidence }) => {
    // The repository's origin, as a server the machine reaches: a bare copy of the commit under test.
    const bare = join(scratch, "origin.git");
    const head = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    execFileSync("git", ["clone", "-q", "--bare", "--depth", "1", `file://${REPO_ROOT}`, bare]);
    const repo = `${HOME}/flow-state-dev`;
    const machine = Machine.start({ image: baseImage("node:24-bookworm", scratch), tarballs: dir, mounts: [`${bare}:/mnt/origin.git:ro`] });
    // The mount keeps the host's owner, whoever runs the goal, and git refuses a repository another user owns
    // (`safe.directory` counts only from global config). Root copies it in and hands it to the person, who clones it.
    machine.run("cp -a /mnt/origin.git /srv/flow-state-dev.git && chown -R node: /srv/flow-state-dev.git", { user: "root", timeout: 600_000 });
    const cloned = machine.run(`git clone -q /srv/flow-state-dev.git ${repo} && git -C ${repo} rev-parse HEAD`, { timeout: 600_000 });
    if (!check("clone", cloned.status === 0 && cloned.out.includes(head), `git clone of the commit under test: ${tail(cloned.out)}`)) return;
    if (!check("committed", machine.run(`test -f ${repo}/.flow-state/settings.json`).status === 0, `the clone at ${head} has no .flow-state/settings.json`)) return;
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const run = machine.spawn(`exec ${npx} start --port ${port} --no-open`, { cwd: repo, env: launch });
    const up = await waitFor(async () => (run.exited() !== null ? "exited" : (await answers(origin)) ? "up" : undefined), 900_000);
    if (!check("start", up === "up", `flow-state start at the root never answered: ${tail(run.log(), 1500)}`)) return;
    includes("banner", run.log(), `Folder: ${repo}`, "start's banner");
    includes("why", run.log(), ".flow-state/settings.json", "start's banner");
    const store = machine.run(`test -f ${repo}/.flow-state/data/workstation/workstation.sqlite && git -C ${repo} status --porcelain`);
    check("store", store.status === 0, `no store at ${repo}/.flow-state/data/workstation/: ${tail(store.out)}`);
    check("clean-tree", store.status === 0 && store.out.trim() === "", `the run left the tree dirty: ${tail(store.out)}`);
    USER = await pageUser(origin);
    const view = await settingsView(origin);
    check("its-settings", (view?.app?.folder as { name?: string } | undefined)?.name === "flow-state-dev", `the Settings screen's folder settings aren't the repository's: ${JSON.stringify(view?.app)}`);
    // Offline, or an origin the machine can't reach: start still serves (FIX-3218 found this in a first run).
    machine.run("pkill -TERM -f 'flow-state start' || true", { user: "root" });
    for (let i = 0; i < 60 && run.exited() === null; i++) await sleep(500);
    machine.run(`git -C ${repo} remote set-url origin /nowhere/flow-state-dev.git`);
    const offlinePort = await freePort();
    const offline = machine.spawn(`exec ${npx} start --port ${offlinePort} --no-open`, { cwd: repo, env: launch });
    const offlineUp = await waitFor(async () => (offline.exited() !== null ? "exited" : (await answers(`http://127.0.0.1:${offlinePort}`)) ? "up" : undefined), 300_000);
    check("offline-origin", offlineUp === "up", `with origin unreachable, start didn't serve: ${tail(offline.log(), 1000)}`);
    machine.remove();
    evidence(`start at a clone of ${head.slice(0, 10)} opened its root, store under its .flow-state/data, tree clean`);
  })
  .run();
