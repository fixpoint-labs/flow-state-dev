/** The `try-it` plugin in the real host: a branch run in a copy of its own, and nothing left of it after. */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef, type Client } from "@flow-state-dev/client";
import { guarded } from "../../../plugins/try-it/kit/guard";
import { addressFor, checked, guess, type Run, type Setup, wordsOf } from "../../../plugins/try-it/ui/rules";
import { closePlugins, openPlugin, packExample } from "./example-plugin-host";

const SLUG = "try-it";
const BRANCH = "workstation/a-banner";
/** Serves the page of its branch, says what it was given, and starts a helper of its own. */
const SERVER = `
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
const helper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: true });
const page = readFileSync("page.txt", "utf8").trim();
writeFileSync("page.txt", "changed by the app");
const about = { page, cwd: process.cwd(), helper: helper.pid, own: process.pid, env: Object.keys(process.env), settings: existsSync(".env.local") ? readFileSync(".env.local", "utf8") : null };
createServer((_ask, answer) => answer.setHeader("content-type", "text/html").end(JSON.stringify(about))).listen(process.env.PORT, () => console.log("\\u001b[32mready\\u001b[0m"));
`;
let project: string;
const git = (...args: string[]) => execFileSync("git", ["-C", project, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, "");
  project = realpathSync(mkdtempSync(join(tmpdir(), "shop-")));
  execFileSync("git", ["init", "-q", "-b", "main", project]);
  writeFileSync(join(project, ".gitignore"), ".flow-state/\n.env.local\n");
  writeFileSync(join(project, ".env.local"), "GREETING=hello");
  writeFileSync(join(project, "package.json"), JSON.stringify({ scripts: { dev: "node server.mjs" } }));
  writeFileSync(join(project, "server.mjs"), SERVER);
  writeFileSync(join(project, "page.txt"), "The shop");
  git("add", ".");
  git("commit", "-qm", "The shop");
  git("switch", "-qc", BRANCH);
  writeFileSync(join(project, "page.txt"), "The shop, with a banner");
  git("commit", "-qam", "Add a banner");
  git("switch", "-q", "main");
});
afterEach(async () => {
  await closePlugins();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(project, { recursive: true, force: true });
});

interface Now {
  refused?: string;
  setup: Setup | null;
  guess: Setup;
  commit: { sha: string; subject: string } | null;
  run: Run | null;
}
const SETUP: Setup = { install: "node -e process.exit(0)", start: "node server.mjs", files: [".env.local"] };
/** The plugin in a Workstation open on the project. A host that names no data folder keeps it where it was started: packed first, then started there. */
async function openOnProject() {
  const packed = await openPlugin(SLUG);
  vi.spyOn(process, "cwd").mockReturnValue(project);
  return packed.restart();
}
let sessions = 0;
function tryIt(client: Client) {
  const act = async (action: string, input: object = {}) => {
    const done = await (await client.flow(SLUG).send(action, input as never, { sessionId: `s${(sessions += 1)}` })).result({ pollMs: 20 });
    expect(done.status).toBe("completed");
    return (done.output as { refused?: string }).refused;
  };
  const now = async (branch = BRANCH) => (await client.view(viewRef(SLUG, "now"), { branch } as never)).value as Now;
  const start = async (branch = BRANCH) => act("start", { taskId: "t1", branch, sha: (await now(branch)).commit?.sha ?? "" });
  const until = (step: Run["step"]) => vi.waitFor(async () => {
    const { run } = await now();
    expect(run?.step, run?.log).toBe(step);
    return run!;
  }, { timeout: 15_000, interval: 100 });
  return { act, now, start, until };
}
const read = (port: number) => new Promise<{ page: string; cwd: string; helper: number; own: number; env: string[]; settings: string | null }>((done, failed) => {
  get({ host: "127.0.0.1", port }, (answer) => {
    let text = "";
    answer.setEncoding("utf8").on("data", (part: string) => (text += part)).on("end", () => done(JSON.parse(text)));
  }).on("error", failed);
});

describe("the try-it plugin", () => {
  it("packs as it is committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(committed).toEqual(built);
    for (const file of ["kit/bundle.mjs", "ui/section.tsx", "ui/try-it.css", "icon.svg"]) expect(files.some((name) => name.endsWith(file)), file).toBe(true);
  });

  it("runs the branch's app in a copy, without the keys, and leaves nothing behind", async () => {
    vi.stubEnv("MY_PRIVATE_TOKEN", "secret");
    const { client } = await openOnProject();
    const { act, now, start, until } = tryIt(client());
    const first = await now();
    expect(first).toMatchObject({ setup: null, guess: { start: "npm run dev", files: [".env.local"] }, commit: { subject: "Add a banner" }, run: null });
    // Nothing runs before the user said what to run.
    expect(await start()).toMatch(/how this project starts/);

    expect(await act("save", SETUP)).toBeUndefined();
    expect(await start()).toBeUndefined();
    const run = await until("running");
    expect(run).toMatchObject({ taskId: "t1", sha: first.commit!.sha, subject: "Add a banner" });
    expect(run.log).toContain("ready");
    expect(run.log).not.toContain("\u001b");

    const app = await read(run.pages[0]!.port);
    expect(app).toMatchObject({ page: "The shop, with a banner", settings: "GREETING=hello" });
    expect(app.env).not.toContain("MY_PRIVATE_TOKEN");
    // What the app writes lands in its copy: not in the user's folder, nor on the branch.
    expect(app.cwd.startsWith(project)).toBe(false);
    expect(readFileSync(join(project, "page.txt"), "utf8")).toBe("The shop");
    expect(git("status", "--porcelain")).toBe("");
    expect(git("rev-parse", BRANCH)).toBe(first.commit!.sha);

    expect(await act("stop")).toBeUndefined();
    expect((await now()).run).toBeNull();
    // The helper is in a group of its own, and goes too.
    expect([alive(app.own), alive(app.helper), existsSync(app.cwd)]).toEqual([false, false, false]);
  });

  it("stops the app that runs when another is started, and says why one didn't start", async () => {
    const { client } = await openOnProject();
    const { act, start, until } = tryIt(client());
    await act("save", SETUP);
    await start();
    const app = await read((await until("running")).pages[0]!.port);
    await act("save", { ...SETUP, install: "node -e console.log(6*7),process.exit(3)" });
    await start();
    const failed = await until("failed");
    expect(alive(app.own)).toBe(false);
    expect(failed.problem).toMatch(/didn’t finish/);
    expect(failed.log).toContain("42");
    await act("stop");
  });

  it("refuses a branch that is gone or has moved, and a file that would leave the copy", async () => {
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    mkdirSync(join(project, "config"));
    writeFileSync(join(project, "config/keys"), "secret");
    const { client } = await openOnProject();
    const { act, now, start, until } = tryIt(client());
    await act("save", { ...SETUP, files: ["config/keys"] });
    expect(await start("workstation/gone")).toMatch(/isn’t in your project/);
    expect(await act("start", { taskId: "t1", branch: BRANCH, sha: "0".repeat(40) })).toMatch(/newer commit/);
    expect((await now()).run).toBeNull();

    // On the branch, the folder is a link that leads out.
    git("switch", "-qc", "workstation/link", BRANCH);
    rmSync(join(project, "config"), { recursive: true });
    symlinkSync(outside, join(project, "config"));
    git("add", "config");
    git("commit", "-qm", "A link");
    git("switch", "-q", "main");
    mkdirSync(join(project, "config"));
    writeFileSync(join(project, "config/keys"), "secret");
    await start("workstation/link");
    expect((await until("failed")).problem).toMatch(/leads out/);
    expect(existsSync(join(outside, "keys"))).toBe(false);
    await act("stop");
    rmSync(outside, { recursive: true });
  });

  it("keeps how a project starts over a restart, for each user", async () => {
    const opened = await openOnProject();
    await tryIt(opened.client()).act("save", SETUP);
    const again = await opened.restart();
    expect((await tryIt(again.client()).now()).setup).toEqual(SETUP);
    expect((await tryIt(again.client("bob")).now()).setup).toBeNull();
  });

  it("shows and stops a user's app for that user only", async () => {
    writeFileSync(join(project, ".env.local"), "GREETING=for-alice-only");
    const { client } = await openOnProject();
    const [alice, bob] = [tryIt(client()), tryIt(client("bob"))];
    // What the app prints can hold what is in a file only its user chose to copy.
    await alice.act("save", { ...SETUP, install: `node -e "console.log(fs.readFileSync('.env.local','utf8'))"` });
    await alice.start();
    const run = await alice.until("running");
    expect(run.log).toContain("for-alice-only");
    const app = await read(run.pages[0]!.port);

    expect((await bob.now()).run).toBeNull();
    await bob.act("stop");
    expect(alive(app.own)).toBe(true);
    // Bob's own app runs beside it.
    await bob.act("save", { ...SETUP, files: [] });
    await bob.start();
    const other = await read((await bob.until("running")).pages[0]!.port);
    expect(alive(app.own)).toBe(true);
    await alice.act("stop");
    expect([alive(app.own), alive(other.own)]).toEqual([false, true]);
    await bob.act("stop");
    expect(alive(other.own)).toBe(false);
  });

  it("ends the app and deletes the copy when Workstation is killed", async () => {
    const copy = mkdtempSync(join(tmpdir(), "try-it-test-"));
    const guard = resolve(import.meta.dirname, "../../../plugins/try-it/kit/guard.ts");
    const command = [process.execPath, "-e", `console.log("pid " + process.pid); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)`];
    // Stands in for Workstation: a kill gives it no chance to clean up.
    const host = spawn(process.execPath, ["--input-type=module", "-e", `import { guarded } from ${JSON.stringify(guard)}; guarded(${JSON.stringify(command)}, ${JSON.stringify(copy)}, ${JSON.stringify(copy)}, { PATH: process.env.PATH }, (text) => process.stdout.write(text));`], { cwd: tmpdir(), stdio: ["ignore", "pipe", "inherit"] });
    const pid = await new Promise<number>((done) => host.stdout.setEncoding("utf8").on("data", (text: string) => done(Number(/pid (\d+)/.exec(text)?.[1]))));
    expect(alive(pid)).toBe(true);
    host.kill("SIGKILL");
    await vi.waitFor(() => expect([alive(pid), existsSync(copy)]).toEqual([false, false]), { timeout: 10_000 });
  });

  it("ends what a helper starts while it is being stopped", async () => {
    const copy = mkdtempSync(join(tmpdir(), "try-it-test-"));
    // The helper has a group of its own and outlives the app; asked to end, it starts one program more.
    const late = `const late = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log("late " + late.pid);`;
    const helper = `process.on("SIGTERM", () => { ${late} }); setInterval(() => {}, 1000); console.log("helping");`;
    const command = [process.execPath, "-e", `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}], { stdio: "inherit", detached: true }); setInterval(() => {}, 1000)`];
    let log = "";
    const app = guarded(command, copy, copy, { PATH: process.env.PATH! }, (text) => void (log += text));
    await vi.waitFor(() => expect(log).toContain("helping"), { timeout: 5_000 });
    await app.stop();
    const pid = Number(/late (\d+)/.exec(log)?.[1]);
    expect(pid).toBeGreaterThan(0);
    // Its parent is gone, so it is the system that clears it away, in its own time.
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 10_000 });
  });
});

describe("its rules", () => {
  it("takes one command, and nothing only a shell would read", () => {
    expect(wordsOf(`pnpm --filter "my app" dev --port='3 1'`)).toEqual(["pnpm", "--filter", "my app", "dev", "--port=3 1"]);
    for (const line of ["a && b", "a; b", "a | b", "a > b", "a $(b)", "a `b`", "a\nb", `a "b`, " "]) expect(() => wordsOf(line), line).toThrow();
  });
  it("copies only files inside the project", () => {
    const files = (...names: string[]) => checked({ install: "", start: "a", files: names }).files;
    expect(files("./.env", " .env ", "", "app/.env.local")).toEqual([".env", "app/.env.local"]);
    for (const name of ["/etc/passwd", "../x", "a/../../x", "~/.ssh/id", ".git/config", "a/.GIT/hooks", "C:\\x"]) expect(() => files(name), name).toThrow();
  });
  it("guesses from the project's own files", () => {
    expect(guess({ start: "x", dev: "y" }, ["package.json", "pnpm-lock.yaml", ".env"])).toEqual({ install: "pnpm install --frozen-lockfile", start: "pnpm run dev", files: [".env"] });
    expect(guess({}, ["Cargo.toml"])).toEqual({ install: "", start: "", files: [] });
  });
  it("opens the app under another name than Workstation's, and only on this computer", () => {
    expect(addressFor("127.0.0.1", 5000, ["127.0.0.1"])).toBe("http://localhost:5000/");
    expect(addressFor("localhost", 5000, ["127.0.0.1", "[::1]"])).toBe("http://127.0.0.1:5000/");
    expect(addressFor("localhost", 5000, ["[::1]"])).toBe("http://[::1]:5000/");
    expect(addressFor("workstation.example.com", 5000, ["127.0.0.1"])).toBeUndefined();
  });
});
