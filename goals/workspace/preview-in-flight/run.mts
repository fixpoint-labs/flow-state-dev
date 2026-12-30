/**
 * Goal check for `goal.md` beside this file: one preview, in the person's
 * primary checkout, showing every in-flight branch that merges cleanly and
 * keeps the app working, naming the rest, and losing nothing of theirs.
 *
 * Real path, no model, out of CI: the real `fsdev worktrees --preview`
 * command, run from a scratch repository's primary checkout, over worktrees a
 * workspace host's root holds and a bare remote on disk. The assertions read
 * the preview's ancestry and tree with git, and boot the tree with this
 * file's own code. The command's output is read only for the names it gives
 * the branches it left out.
 *
 * Built on the goal DSL: one check, each assertion its own tag (`p5:tree-boots`);
 * the control is declared on the goal and read by the build.
 *
 * Run:      pnpm tsx goals/workspace/preview-in-flight/run.mts
 *           GOAL_ORDER=reverse  (the same, with the branch list in the other order)
 * Controls: GOAL_CONTROL=no-boot (no boot gate: must FAIL p5:one-of-pair, p5:culprit-named and p5:tree-boots, and nothing else)
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { goal } from "../../lib/goal.mts";

const REVERSE = process.env.GOAL_ORDER === "reverse";
const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const TSX = join(REPO, "node_modules/.bin/tsx");
const FSDEV = join(REPO, "packages/fsdev/bin/fsdev.ts");

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const gitOk = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, stdio: "ignore" }).status === 0;
const put = (cwd: string, file: string, text: string, message: string) => {
  mkdirSync(join(cwd, file, ".."), { recursive: true });
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", message);
};
const route = (path: string) => `${JSON.stringify({ path })}\n`;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// The scratch app boots on the port it is given and serves /health, unless two route files claim one path.
const APP = `import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
const paths = readdirSync("routes").map((f) => JSON.parse(readFileSync("routes/" + f, "utf8")).path);
const dup = paths.find((p, i) => paths.indexOf(p) !== i);
if (dup) { console.error("route registered twice: " + dup); process.exit(1); }
createServer((q, r) => { r.statusCode = q.url === "/health" ? 200 : 404; r.end("ok"); }).listen(Number(process.argv[2]), "127.0.0.1");
`;
// Each branch's checks: no BROKEN marker, each route parses. They can't see two files claim one path.
// Every run leaves a line in the scratch directory's log, so the check counts runs without asking the build.
const CHECKS = `import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
appendFileSync(process.env.CHECK_LOG ?? "../../check-runs.log", process.cwd() + "\\n");
if (existsSync("BROKEN")) { console.error("BROKEN marker"); process.exit(1); }
for (const f of readdirSync("routes")) JSON.parse(readFileSync("routes/" + f, "utf8"));
`;

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });

/** This check's own reading of a tree: boot it with its own code and ask /health. */
async function serves(tree: string): Promise<boolean> {
  const port = await freePort();
  const child = spawn("node", ["app.mjs", String(port)], { cwd: tree, stdio: "ignore" });
  let exited = false;
  child.on("exit", () => (exited = true));
  try {
    for (let i = 0; i < 50 && !exited; i++) {
      const answer = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
      if (answer?.status === 200) return true;
      await sleep(80);
    }
    return false;
  } finally {
    child.kill("SIGKILL");
  }
}

await goal("workspace › it previews every in-flight branch in one checkout", { model: "n/a" })
  // No boot gate: it must redden these, and nothing else.
  .control("no-boot", { mustFail: ["p5:one-of-pair", "p5:culprit-named", "p5:tree-boots"] })
  .it("one preview shows every in-flight branch that merges and boots, names the rest, and loses nothing", async ({ control, check, over, evidence: held, defer }) => {
  const S = mkdtempSync(join(tmpdir(), "preview-in-flight-"));
  defer(() => rmSync(S, { recursive: true, force: true }));
  const evidence: string[] = [];
  const expect = (name: string, ok: boolean, detail = "") => {
    if (check(name, ok, detail)) evidence.push(name);
  };
  {
    git(S, "init", "-q", "--bare", "-b", "main", "remote.git");
    const primary = join(S, "primary");
    git(S, "init", "-q", "-b", "main", "primary");
    for (const [key, value] of [["user.email", "a@b.c"], ["user.name", "t"], ["commit.gpgsign", "false"]]) git(primary, "config", "--local", key, value);
    put(primary, "app.mjs", APP, "app");
    put(primary, "checks.mjs", CHECKS, "checks");
    put(primary, "routes/home.json", route("/"), "home");
    put(primary, "shared.txt", "line\n", "shared");
    put(primary, "notes.md", "notes\n", "notes");
    put(primary, "pnpm-lock.yaml", "lock: 1\n", "lock");
    git(primary, "remote", "add", "origin", join(S, "remote.git"));
    git(primary, "push", "-q", "-u", "origin", "main");
    writeFileSync(join(S, "boots.mjs"), `export const PREVIEW_BOOTS = [{ id: "scratch-app", command: ["node", "app.mjs", "{port}"], loaded: "/health", timeoutMs: 5000 }];\n`);

    // In-flight branches, each in its own worktree under the host's root, cut from origin/main as workers are.
    const root = join(S, "runs");
    const wt = (branch: string) => join(root, branch);
    const feature = (branch: string, edit?: (dir: string) => void) => {
      git(primary, "worktree", "add", "-q", "-b", branch, wt(branch), "origin/main");
      edit?.(wt(branch));
    };
    feature("export", (d) => { put(d, "routes/export.json", route("/export"), "export"); put(d, "shared.txt", "line\nexport\n", "export shared"); });
    feature("login", (d) => put(d, "routes/login.json", route("/login"), "login"));
    feature("docs", (d) => put(d, "shared.txt", "line\ndocs\n", "docs shared"));
    feature("fresh");
    feature("lock", (d) => put(d, "pnpm-lock.yaml", "lock: 2\n", "lockfile"));
    feature("red", (d) => put(d, "BROKEN", "x\n", "broken"));
    feature("pairA", (d) => put(d, "routes/pa.json", route("/report"), "report a"));
    feature("pairB", (d) => put(d, "routes/pb.json", route("/report"), "report b"));
    // The list order is the merge order: the earlier of a conflicting or breaking pair stays.
    const order = ["export", "login", "docs", "fresh", "lock", "red", "pairA", "pairB"];
    for (const branch of REVERSE ? [...order].reverse() : order) git(primary, "config", "--local", "--add", "preview.branch", branch);
    const [keptOfConflict, droppedOfConflict] = REVERSE ? ["docs", "export"] : ["export", "docs"];
    const [keptOfPair, droppedOfPair] = REVERSE ? ["pairB", "pairA"] : ["pairA", "pairB"];

    const build = (...extra: string[]) => {
      const args = [FSDEV, "worktrees", root, "--preview", "--user", "u", "--checks", "node checks.mjs", ...(control === "no-boot" ? [] : ["--boot", join(S, "boots.mjs")]), ...extra];
      const result = spawnSync(TSX, args, { cwd: primary, encoding: "utf8", env: { ...process.env, CHECK_LOG: join(S, "check-runs.log") } });
      return { code: result.status, out: `${result.stdout}${result.stderr}` };
    };
    const head = () => git(primary, "rev-parse", "HEAD");
    const inPreview = (branch: string) => gitOk(primary, "merge-base", "--is-ancestor", `refs/heads/${branch}`, "HEAD");
    const tip = (branch: string) => git(primary, "rev-parse", `refs/heads/${branch}`);
    const checkRuns = (branch: string) => (existsSync(join(S, "check-runs.log")) ? readFileSync(join(S, "check-runs.log"), "utf8").split("\n").filter((line) => line === wt(branch)).length : 0);
    const named = (out: string, branch: string, word: RegExp) => out.split("\n").some((line) => line.startsWith(`left out  ${branch}:`) && word.test(line));

    // ── P1 turn on, with the person's own uncommitted edits in the primary
    appendFileSync(join(primary, "notes.md"), "my unfinished thought\n");
    writeFileSync(join(primary, "scratch.txt"), "untracked\n");
    const first = build();
    evidence.push(`first build exit ${first.code}`);
    expect("p1:on-preview", git(primary, "symbolic-ref", "--short", "HEAD") === "preview/u", git(primary, "symbolic-ref", "--short", "HEAD"));
    expect("p1:no-upstream", !gitOk(primary, "config", "--get", "branch.preview/u.remote"));
    const editsKept = () => readFileSync(join(primary, "notes.md"), "utf8").includes("my unfinished thought") && existsSync(join(primary, "scratch.txt"));
    expect("p1:edits-kept", editsKept());

    // ── P2 good tips in, with their files; the conflict out and named; the fresh branch contained
    const good = over("good branches", [keptOfConflict, "login", keptOfPair]);
    expect("p2:good-in", good.every(inPreview), good.filter((b) => !inPreview(b)).join(", "));
    const files: Record<string, string> = { export: "routes/export.json", login: "routes/login.json", docs: "shared.txt", pairA: "routes/pa.json", pairB: "routes/pb.json" };
    expect("p2:files-on-disk", good.every((b) => existsSync(join(primary, files[b]!))));
    expect("p2:conflict-out", !inPreview(droppedOfConflict));
    expect("p2:conflict-named", named(first.out, droppedOfConflict, /conflicts.*shared\.txt/), first.out);
    expect("p2:fresh-contained", tip("fresh") === git(primary, "rev-parse", "origin/main") && inPreview("fresh") && !first.out.includes("left out  fresh:"));
    // ── P3, P4 red and lockfile branches out and named
    expect("p3:red-out", !inPreview("red") && named(first.out, "red", /checks red/), first.out);
    expect("p4:lock-out", !inPreview("lock") && named(first.out, "lock", /install owed/), first.out);
    // ── P5 the pair: green and booting alone, clean together, broken together; the preview holds one
    const aloneGreen = (b: string) => spawnSync("node", ["checks.mjs"], { cwd: wt(b), env: { ...process.env, CHECK_LOG: join(S, "alone.log") } }).status === 0;
    expect("p5:each-alone", aloneGreen("pairA") && aloneGreen("pairB") && (await serves(wt("pairA"))) && (await serves(wt("pairB"))));
    const pair = join(S, "pair");
    git(primary, "worktree", "add", "-q", "--detach", pair, "origin/main");
    const together = gitOk(pair, "merge", "-q", "--no-edit", "pairA") && gitOk(pair, "merge", "-q", "--no-edit", "pairB");
    expect("p5:together-breaks", together && !(await serves(pair)));
    expect("p5:one-of-pair", inPreview(keptOfPair) && !inPreview(droppedOfPair), `${keptOfPair}=${inPreview(keptOfPair)} ${droppedOfPair}=${inPreview(droppedOfPair)}`);
    expect("p5:culprit-named", named(first.out, droppedOfPair, new RegExp(`boot.*${keptOfPair}`)), first.out);
    expect("p5:tree-boots", await serves(primary));

    // ── P3 a result kept by tip is not rerun; a moved branch is checked again, once
    const loginRuns = checkRuns("login");
    const again = build();
    expect("p3:kept-by-tip", checkRuns("login") === loginRuns && again.code === 0, `runs ${loginRuns} -> ${checkRuns("login")}, exit ${again.code}`);
    put(wt("login"), "BROKEN", "x\n", "login now broken");
    const moved = build();
    expect("p3:moved-rechecked", !inPreview("login") && checkRuns("login") === loginRuns + 1 && named(moved.out, "login", /checks red/), moved.out);
    expect("p1:edits-survive-rebuild", editsKept());

    // ── new: a branch cut from the preview is left out and named, though its own commit is clean
    git(primary, "worktree", "add", "-q", "-b", "cut", wt("cut"), "preview/u");
    put(wt("cut"), "routes/cut.json", route("/cut"), "work on a branch cut from the preview");
    const cut = build();
    expect("cut:out", !inPreview("cut") && !existsSync(join(primary, "routes/cut.json")));
    expect("cut:named", named(cut.out, "cut", /made on the preview/), cut.out);
    git(primary, "worktree", "remove", "--force", wt("cut"));
    git(primary, "branch", "-D", "cut");

    // ── P7 a hand resolution replays; a hand commit blocks a rebuild
    const hand = spawnSync("git", ["merge", "--no-ff", "--no-edit", droppedOfConflict], { cwd: primary });
    expect("p7:setup-conflicts", hand.status !== 0);
    const resolved = "line\nexport\ndocs\n";
    writeFileSync(join(primary, "shared.txt"), resolved);
    git(primary, "add", "shared.txt");
    git(primary, "commit", "-q", "--no-edit");
    const replay = build();
    expect("p7:hand-fix-replays", replay.code === 0 && inPreview(droppedOfConflict) && readFileSync(join(primary, "shared.txt"), "utf8") === resolved, replay.out);
    put(primary, "hand.txt", "mine\n", "a hand commit on the preview");
    const handHead = head();
    const blocked = build();
    expect("p7:hand-commit-blocks", blocked.code !== 0 && head() === handHead, blocked.out);
    git(primary, "reset", "-q", "--keep", "HEAD~1");

    // ── one writer: a second build while one holds the lock is told who and since when
    const common = git(primary, "rev-parse", "--path-format=absolute", "--git-common-dir");
    writeFileSync(join(common, "fsdev-preview", "u.lock"), JSON.stringify({ owner: "the other builder", token: "t", pid: 1, at: Date.now() }));
    const busyHead = head();
    const busy = build();
    expect("d5:busy", busy.code !== 0 && /held by the other builder/.test(busy.out) && head() === busyHead, busy.out);
    rmSync(join(common, "fsdev-preview", "u.lock"));

    // ── P1 main changed a file the person edits: the rebuild stops, HEAD and the edit kept
    const maint = join(S, "maint");
    git(S, "clone", "-q", join(S, "remote.git"), maint);
    for (const [key, value] of [["user.email", "a@b.c"], ["user.name", "t"], ["commit.gpgsign", "false"]]) git(maint, "config", key, value);
    put(maint, "notes.md", "notes changed on main\n", "main edits notes");
    git(maint, "push", "-q", "origin", "main");
    const keepHead = head();
    const stopped = build();
    expect("p1:reset-stops", stopped.code !== 0 && head() === keepHead && editsKept(), stopped.out);

    // ── P6 nothing boots, not even the base: the preview stays where it was
    git(primary, "checkout", "-q", "--", "notes.md");
    put(maint, "routes/home2.json", route("/"), "main now registers / twice");
    git(maint, "push", "-q", "origin", "main");
    const before = head();
    const broken = build();
    expect("p6:head-stays", control === "no-boot" ? true : head() === before, broken.out);
    expect("p6:no-branch-blamed", control === "no-boot" ? true : !/^left out  \S+: .*doesn't boot/m.test(broken.out) && /doesn't boot on the base itself/.test(broken.out), broken.out);

    held(`${evidence.length} assertions held (${evidence.join(", ")})`);
  }
  })
  .run();
