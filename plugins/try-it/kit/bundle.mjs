// ../../plugins/try-it/kit/index.ts
import { dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/try-it/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/try-it/ui/rules.ts
var Refused = class extends Error {
};
var OPERATOR = /&&|\|\||[|;&<>`\n\r]|\$\(/;
function wordsOf(line) {
  if (OPERATOR.test(line)) throw new Refused("Write one command, without &&, |, ; or >. For more steps, make a script in your project and name that.");
  const words = [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, (_all, double, single) => double ?? single ?? ""));
  if (/["']/.test(line.replace(/"[^"]*"|'[^']*'/g, ""))) throw new Refused("A quote in that command is never closed.");
  if (words.length === 0) throw new Refused("Say which command starts the app.");
  return words;
}
function checked(setup) {
  const [install, start2] = [setup.install.trim(), setup.start.trim()];
  wordsOf(start2);
  if (install !== "") wordsOf(install);
  const files = [...new Set(setup.files.map((file) => file.trim().replace(/^\.\//, "")).filter((file) => file !== ""))];
  for (const file of files) if (/^[/\\~]|^[a-z]:|\\/i.test(file) || file.split("/").some((part) => part === "" || part === "." || part === ".." || part.toLowerCase() === ".git")) throw new Refused(`Name a file inside your project, not ${file}.`);
  return { install, start: start2, files };
}
function guess(scripts, names) {
  const has = (name) => names.includes(name);
  if (!has("package.json")) return { install: "", start: "", files: [] };
  const [tool, install] = has("pnpm-lock.yaml") ? ["pnpm", "pnpm install --frozen-lockfile"] : has("yarn.lock") ? ["yarn", "yarn install"] : has("bun.lock") || has("bun.lockb") ? ["bun", "bun install"] : ["npm", has("package-lock.json") ? "npm ci" : "npm install"];
  const script = ["dev", "start", "serve"].find((name) => typeof scripts[name] === "string");
  return { install, start: script === void 0 ? "" : `${tool} run ${script}`, files: [".env", ".env.local"].filter(has) };
}

// ../../plugins/try-it/kit/project.ts
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { isStrictlyInside } from "@flow-state-dev/workspace";
var run = promisify(execFile);
var git = async (folder, ...args) => (await run("git", ["-C", folder, ...args], { maxBuffer: 1 << 24 })).stdout.trim();
async function projectFolder(ctx) {
  const data = ctx.dataRoot;
  const at = data === void 0 ? -1 : `${data}${sep}`.lastIndexOf(`${sep}.flow-state${sep}`);
  if (data === void 0 || at === -1) throw new Refused("Workstation isn\u2019t open on a folder, so there is no app to run.");
  const folder = resolve(data.slice(0, at) || sep);
  return git(folder, "rev-parse", "--show-toplevel").catch(() => {
    throw new Refused("This folder isn\u2019t a git project, so there is no branch to run.");
  });
}
async function commitOf(folder, branch2) {
  try {
    const sha = await git(folder, "rev-parse", "--verify", "--quiet", "--end-of-options", `refs/heads/${branch2}^{commit}`);
    return { sha, subject: (await git(folder, "log", "-1", "--format=%s", sha)).slice(0, 200) };
  } catch {
    return null;
  }
}
async function guessFor(folder) {
  const names = await readdir(folder);
  const scripts = await readFile(join(folder, "package.json"), "utf8").then((text) => JSON.parse(text).scripts ?? {}).catch(() => ({}));
  const found = guess(scripts, names);
  const held = new Set((await git(folder, "ls-files", "--", ...found.files).catch(() => "")).split("\n"));
  return { ...found, files: found.files.filter((file) => !held.has(file)) };
}
async function copyOf(folder, sha, files, made) {
  const copy = await realpath(await mkdtemp(join(tmpdir(), "try-it-")));
  made(copy);
  const from = await git(folder, "rev-parse", "--path-format=absolute", "--git-common-dir");
  await git(folder, "clone", "--quiet", "--shared", "--no-checkout", "--", from, copy);
  await git(copy, "checkout", "--quiet", "--detach", sha);
  await git(copy, "remote", "remove", "origin");
  for (const file of files) {
    const source = join(folder, file);
    if (!await stat(source).then((found) => found.isFile(), () => false)) throw new Refused(`There is no file ${file} in your project to copy. Change the setup if it isn\u2019t needed.`);
    const target = join(copy, file);
    const parent = await realpathOfNearest(dirname(target));
    if (parent !== copy && !isStrictlyInside(parent, copy)) throw new Refused(`${file} wasn\u2019t copied: on this branch its folder is a link that leads out of the project.`);
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { force: true, recursive: true });
    await copyFile(source, target, constants.COPYFILE_EXCL);
  }
}
var realpathOfNearest = (path) => realpath(path).catch(() => realpathOfNearest(dirname(path)));

// ../../plugins/try-it/kit/runner.ts
import { rm as rm2 } from "node:fs/promises";
import { createServer } from "node:net";
import { HARNESS_BASE_PASS, harnessEnv } from "@flow-state-dev/core/harness";

// ../../plugins/try-it/kit/guard.ts
import { spawn } from "node:child_process";
var BETWEEN = `
const { spawn, execFileSync } = require("node:child_process");
const { rmSync } = require("node:fs");
const [[file, ...args], copy] = JSON.parse(process.argv[1]);
const child = spawn(file, args, { stdio: ["ignore", "inherit", "inherit"] });
// All it has seen: one whose parent ended is under nothing any more, and may still start others.
const known = new Set();
const under = () => {
  const all = execFileSync("ps", ["-axo", "pid=,ppid=,pgid="], { encoding: "utf8" }).trim().split("\\n").map((line) => line.trim().split(/\\s+/).map(Number));
  const mine = new Set([process.pid, ...known]);
  for (let before = 0; before !== mine.size; ) {
    before = mine.size;
    for (const [pid, parent, group] of all) if (mine.has(parent) || mine.has(group)) mine.add(pid);
  }
  mine.delete(process.pid);
  return mine;
};
const send = (signal) => {
  try { for (const pid of under()) known.add(pid); } catch {}
  if (child.pid) known.add(child.pid);
  for (const pid of known) try { process.kill(pid, signal); } catch {}
};
const gone = () => [...known].every((pid) => { try { process.kill(pid, 0); return false; } catch { return true; } });
let code;
let ending = false;
let cut = false;
const end = () => {
  if (ending) return;
  ending = true;
  send("SIGTERM");
  const since = Date.now();
  const wait = setInterval(() => {
    if (!gone() && Date.now() - since < 3000) return;
    clearInterval(wait);
    send("SIGKILL");
    if (cut) try { process.chdir("/"); rmSync(copy, { recursive: true, force: true, maxRetries: 5 }); } catch {}
    process.exit(code ?? 0);
  }, 50);
};
const stop = () => { cut = true; end(); };
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, stop);
process.stdin.on("end", stop).on("error", stop).resume();
child.on("error", (error) => { console.error(error.code === "ENOENT" ? "There is no command named " + file + " on this computer." : error.message); process.exit(127); });
child.on("exit", (status) => { code = status ?? 1; end(); });
`;
function guarded(words, cwd, copy, env, heard) {
  const child = spawn(process.execPath, ["-e", BETWEEN, JSON.stringify([words, copy])], { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
  child.stdin.on("error", () => void 0);
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", heard);
  const ended = new Promise((done) => {
    child.once("exit", (code) => done(code ?? 1));
    child.once("error", (error) => (heard(error.message), done(127)));
  });
  return { pid: child.pid ?? -1, ended, stop: async () => (child.stdin.end(), void await ended) };
}

// ../../plugins/try-it/kit/ports.ts
import { execFile as execFile2 } from "node:child_process";
import { request } from "node:http";
import { promisify as promisify2 } from "node:util";
var run2 = promisify2(execFile2);
async function under(root) {
  const { stdout } = await run2("ps", ["-axo", "pid=,ppid=,pgid="], { maxBuffer: 1 << 24 });
  const all = stdout.trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  const mine = /* @__PURE__ */ new Set([root]);
  for (let before = 0; before !== mine.size; ) {
    before = mine.size;
    for (const [pid, parent, group] of all) if (mine.has(parent) || mine.has(group)) mine.add(pid);
  }
  return [...mine];
}
async function listening(root, given) {
  try {
    const { stdout } = await run2("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", (await under(root)).join(","), "-Fn"], { timeout: 5e3 }).catch((error) => {
      if (error.code === "ENOENT") throw error;
      return { stdout: error.stdout ?? "" };
    });
    return [...new Set([...stdout.matchAll(/^n.*:(\d+)$/gm)].map(([, port]) => Number(port)))];
  } catch {
    return [given];
  }
}
var answers = (host, port) => new Promise((done) => {
  const sent = request({ host, port, path: "/", headers: { accept: "text/html", host: `localhost:${port}` }, timeout: 1e4 }, (answer2) => {
    answer2.destroy();
    const code = answer2.statusCode ?? 0;
    done(code >= 300 && code < 400 || (answer2.headers["content-type"] ?? "").includes("text/html") ? "page" : "data");
  });
  sent.on("error", () => done(void 0)).on("timeout", () => (sent.destroy(), done(void 0))).end();
});
async function pagesOf(root, given) {
  const found = await Promise.all(
    (await listening(root, given)).map(async (port) => {
      const [four, six] = await Promise.all([answers("127.0.0.1", port), answers("::1", port)]);
      return { port, on: [...four ? ["127.0.0.1"] : [], ...six ? ["[::1]"] : []], html: four === "page" || six === "page" };
    })
  );
  const rank = ({ port, html }) => (html ? 0 : 2) + (port === given ? 0 : 1);
  return found.filter((page) => page.on.length > 0).sort((a, b) => rank(a) - rank(b) || a.port - b.port);
}

// ../../plugins/try-it/kit/runner.ts
var LONGEST = 2 * 60 * 6e4;
var LOG = 6e3;
var PAGELESS = 15e3;
var running = /* @__PURE__ */ new Map();
var currentRun = (user, folder) => {
  const run4 = running.get(user)?.run;
  return run4?.folder === folder ? run4 : null;
};
var freePort = () => new Promise((done, failed) => {
  const server = createServer().once("error", failed);
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});
var CONTROL = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])|[\u0000-\u0008\u000b-\u001f\u007f]/g;
async function start(user, about, commit2, setup) {
  if (process.platform === "win32") throw new Refused("Try it doesn\u2019t work on Windows yet.");
  await stop(user);
  const mine = { run: { ...about, ...commit2, step: "copying", log: "", pages: [], problem: null, at: Date.now() }, stopped: false, over: Promise.resolve() };
  running.set(user, mine);
  mine.over = go(mine, setup).catch((error) => {
    if (!mine.stopped) mine.run = { ...mine.run, step: "failed", pages: [], problem: error instanceof Refused ? error.message : `The copy couldn\u2019t be made. ${error instanceof Error ? error.message.slice(0, 300) : ""}` };
  }).finally(async () => {
    clearTimeout(mine.timer);
    if (mine.copy !== void 0) await rm2(mine.copy, { recursive: true, force: true, maxRetries: 5 }).catch(() => void 0);
  });
}
async function stop(user) {
  const mine = running.get(user);
  if (mine === void 0) return;
  mine.stopped = true;
  await mine.process?.stop();
  await mine.over;
  if (running.get(user) === mine) running.delete(user);
}
async function go(mine, setup) {
  const say = (change) => void (mine.run = { ...mine.run, ...change });
  const heard = (text) => say({ log: (mine.run.log + text.replace(/\r\n/g, "\n").replace(CONTROL, "")).slice(-LOG) });
  const port = await freePort();
  const env = { ...harnessEnv({ pass: [...HARNESS_BASE_PASS, "LANG", "LC_ALL", "LOGNAME"] }), PORT: String(port), BROWSER: "none" };
  await copyOf(mine.run.folder, mine.run.sha, setup.files, (copy2) => mine.copy = copy2);
  const copy = mine.copy;
  const begin = (line) => {
    if (mine.stopped) return void 0;
    heard(`${mine.run.log === "" ? "" : "\n"}$ ${line}
`);
    return mine.process = guarded(wordsOf(line), copy, copy, env, heard);
  };
  if (setup.install !== "") {
    say({ step: "installing" });
    const code = await begin(setup.install)?.ended;
    if (mine.stopped) return;
    if (code !== 0) throw new Refused(`\u201C${setup.install}\u201D didn\u2019t finish.`);
  }
  say({ step: "starting" });
  const app = begin(setup.start.replaceAll("{port}", String(port)));
  if (app === void 0) return;
  mine.timer = setTimeout(() => {
    say({ step: "failed", pages: [], problem: "It was stopped after two hours." });
    mine.stopped = true;
    void app.stop();
  }, LONGEST);
  mine.timer.unref();
  let over = false;
  const ended = app.ended.finally(() => over = true);
  let answered;
  while (!over && !mine.stopped) {
    const pages = await pagesOf(app.pid, port);
    if (pages.length > 0) answered ??= Date.now();
    if (!over && !mine.stopped && (pages.some((page) => page.html) || answered !== void 0 && pages.length > 0 && Date.now() - answered > PAGELESS)) {
      say({ step: "running", pages: pages.map(({ port: port2, on }) => ({ port: port2, on: [...on] })) });
      break;
    }
    await Promise.race([ended, new Promise((next) => setTimeout(next, 700))]);
  }
  const was = mine.run.step;
  await ended;
  if (!mine.stopped) throw new Refused(was === "running" ? "The app stopped by itself." : `\u201C${setup.start}\u201D ended before the app had a page to open.`);
}

// ../../plugins/try-it/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";
var setupSchema = z.object({ install: z.string().max(500), start: z.string().max(500), files: z.array(z.string().max(300)).max(20) });
var keptSchema = z.object({ projects: z.record(setupSchema) });
var resources = { tryIt: defineResource({ ref: "try-it/projects", scope: "user", flowIsolation: false, stateSchema: keptSchema, default: { projects: {} } }) };
var ref = (ctx) => ctx.resources.tryIt;
var readSetup = (ctx, folder) => {
  const { projects } = ref(ctx).state;
  return Object.hasOwn(projects, folder) ? projects[folder] : null;
};
var keepSetup = (ctx, folder, setup) => retryOnConflict(() => updateStateWith(ref(ctx), ((now2) => ({ state: { projects: { ...now2.projects, [folder]: setup } }, result: null }))));

// ../../plugins/try-it/kit/flow.ts
var commit = z2.object({ sha: z2.string(), subject: z2.string() });
var run3 = commit.extend({
  taskId: z2.string(),
  branch: z2.string(),
  step: z2.enum(["copying", "installing", "starting", "running", "failed"]),
  log: z2.string(),
  pages: z2.array(z2.object({ port: z2.number(), on: z2.array(z2.string()) })),
  problem: z2.string().nullable(),
  at: z2.number()
});
var branch = z2.string().min(1).max(300);
var answer = z2.object({ refused: z2.string().optional() });
var inWords = async (work) => {
  try {
    await work();
    return {};
  } catch (error) {
    if (error instanceof Refused) return { refused: error.message };
    throw error;
  }
};
var userOf = (ctx) => ctx.user.identity.id;
var now = defineView({
  scope: "user",
  description: "How the open project starts, the newest commit of a branch, and the app being tried, if one is.",
  block: handler({
    name: "try-it-now",
    inputSchema: z2.object({ branch }),
    outputSchema: z2.object({ refused: z2.string().optional(), setup: setupSchema.nullable(), guess: setupSchema, commit: commit.nullable(), run: run3.nullable() }),
    resources,
    execute: async (input, ctx) => {
      const none = { install: "", start: "", files: [] };
      try {
        const folder = await projectFolder(ctx);
        const setup = readSetup(ctx, folder);
        const current = currentRun(userOf(ctx), folder);
        return {
          setup,
          guess: setup === null ? await guessFor(folder) : none,
          commit: await commitOf(folder, input.branch),
          run: current && { ...current, pages: current.pages.map(({ port, on }) => ({ port, on: [...on] })) }
        };
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { refused: error.message, setup: null, guess: none, commit: null, run: null };
      }
    }
  })
});
var save = handler({
  name: "try-it-save",
  inputSchema: setupSchema,
  outputSchema: answer,
  resources,
  execute: (input, ctx) => inWords(async () => keepSetup(ctx, await projectFolder(ctx), checked(input)))
});
var last = Promise.resolve();
var inTurn = (work) => {
  const next = last.then(work);
  last = next.catch(() => void 0);
  return next;
};
var startInput = z2.object({
  taskId: z2.string().min(1).max(200),
  branch,
  /** The commit the user saw. */
  sha: z2.string().max(64)
});
var startIt = handler({
  name: "try-it-start",
  inputSchema: startInput,
  outputSchema: answer,
  resources,
  execute: (input, ctx) => inWords(
    () => inTurn(async () => {
      const folder = await projectFolder(ctx);
      const setup = readSetup(ctx, folder);
      if (setup === null) throw new Refused("Say how this project starts first.");
      const found = await commitOf(folder, input.branch);
      if (found === null) throw new Refused("That branch isn\u2019t in your project any more.");
      if (found.sha !== input.sha) throw new Refused("The branch has a newer commit now. Have a look, and press again.");
      await start(userOf(ctx), { folder, taskId: input.taskId, branch: input.branch }, found, setup);
    })
  )
});
var stopIt = handler({ name: "try-it-stop", inputSchema: z2.object({}), outputSchema: answer, execute: (_input, ctx) => inWords(() => inTurn(() => stop(userOf(ctx)))) });
var createFlow = () => defineFlow({
  kind: "try-it",
  actions: { save: { inputSchema: setupSchema, block: save }, start: { inputSchema: startInput, block: startIt }, stop: { inputSchema: z2.object({}), block: stopIt } },
  views: { now }
})({ id: "try-it" });

// ../../plugins/try-it/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { resultSections: "workstation.resultSections" } };
var index_default = defineKit({
  name: "try-it",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.resultSections]: { "try-it": { title: "Try it", order: 10, entry: join2(dirname2(fileURLToPath(import.meta.url)), "..", "ui", "section.tsx") } }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
