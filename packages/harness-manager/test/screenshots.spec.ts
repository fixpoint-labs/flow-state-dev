/**
 * `commandCheck`'s `screenshots`: after the checks pass, a run that changed a
 * matching path is photographed by the project's own command at its head (in
 * its checkout) and at its base (in a clean copy of the base commit), and the
 * pairs are kept in the running user's files. Evidence, never a gate.
 *
 * Real git checkouts and real commands; only the user's file store is a
 * stand-in on the context, recording what was kept.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USER_ATTACHMENT_SEAM, type NewUserFile, type UserAttachmentSeam } from "@flow-state-dev/core/internal";
import type { FileContent } from "@flow-state-dev/core/items";
import { afterAll, describe, expect, it } from "vitest";
import { commandCheck, type CompletionRunContext, type ModeDoneVerdict, type ModeSpec } from "../src";
import { MAX_SCREENSHOTS } from "../src/screenshots";
import { ATTACHMENT_LIMITS } from "@flow-state-dev/core/attachments";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** The project's screenshot command: one screen drawn from `ui/page.txt`, one that never changes, and a log of where it ran. */
const SHOOT = [
  `import { appendFileSync, readFileSync, writeFileSync } from "node:fs";`,
  `const dir = process.env.FSD_SCREENSHOTS_DIR;`,
  `if (process.env.SLOW) await new Promise((done) => setTimeout(done, 10_000));`,
  `appendFileSync(process.env.SHOT_LOG, process.cwd() + "\\n");`,
  `writeFileSync(dir + "/page.png", "PNG:" + readFileSync("ui/page.txt", "utf8").trim());`,
  `writeFileSync(dir + "/still.png", "PNG:still");`,
  `if (process.env.BIG) for (const name of ["page", "still"]) writeFileSync(dir + "/" + name + ".png", Buffer.alloc(Number(process.env.BIG), name));`,
  `for (let i = 0; i < Number(process.env.EXTRA ?? 0); i += 1) writeFileSync(dir + "/extra-" + i + ".png", "PNG:" + i + readFileSync("ui/page.txt", "utf8"));`,
].join("\n");

function repo(objectFormat: "sha1" | "sha256" = "sha1") {
  const dir = mkdtempSync(join(tmpdir(), "harness-manager-shots-"));
  dirs.push(dir);
  const cwd = join(dir, "checkout");
  mkdirSync(join(cwd, "ui"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main", `--object-format=${objectFormat}`);
  writeFileSync(join(cwd, "ui", "page.txt"), "red\n");
  writeFileSync(join(cwd, "README.md"), "# Project\n");
  writeFileSync(join(cwd, "shoot.mjs"), SHOOT);
  writeFileSync(join(cwd, "fail.mjs"), `console.error("no browser here"); process.exit(1);\n`);
  git("add", ".");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const commit = (path: string, text: string) => {
    writeFileSync(join(cwd, path), text);
    git("add", ".");
    git("commit", "-q", "-m", `edit ${path}`);
  };
  return { dir, cwd, base, git, commit, log: join(dir, "shots.log") };
}

/** A stand-in for the user's file store: records each file kept and hands back a reference. */
function keeper() {
  const kept = new Map<string, NewUserFile>();
  const seam: Pick<UserAttachmentSeam, "store"> = {
    store: async (files) =>
      files.map((file): FileContent => {
        const data = `fsd-blob:b_${kept.size + 1}`;
        kept.set(data, file);
        return { type: "file", mediaType: file.mediaType, ...(file.filename === undefined ? {} : { filename: file.filename }), data };
      }),
  };
  return { kept, ctx: { [USER_ATTACHMENT_SEAM]: seam }, text: (ref: string | null) => (ref === null ? null : Buffer.from(kept.get(ref)!.bytes).toString()) };
}

const MODE: ModeSpec = { name: "default", instructions: () => "", doneWhen: { check: () => true } };

async function check(
  r: ReturnType<typeof repo>,
  options: {
    command?: string;
    paths?: string[];
    checks?: string[];
    extra?: number;
    big?: number;
    slow?: boolean;
    ctx?: object;
    signal?: AbortSignal;
    commands?: () => Promise<Array<{ command: string; paths: string[] }>>;
  } = {},
): Promise<ModeDoneVerdict> {
  const mode = commandCheck(MODE, {
    commands: options.checks ?? [],
    timeoutMs: 30_000,
    screenshots: {
      commands: options.commands ?? [{ command: options.command ?? "node shoot.mjs", paths: options.paths ?? ["ui/**"] }],
      timeoutMs: 30_000,
      env: { SHOT_LOG: r.log, EXTRA: String(options.extra ?? 0), ...(options.big === undefined ? {} : { BIG: String(options.big) }), ...(options.slow === true ? { SLOW: "1" } : {}) },
    },
  });
  const run = { workspacePath: r.cwd, baseCommit: r.base, stopReport: "finished", answer: null, ctx: options.ctx ?? keeper().ctx, signal: options.signal } as unknown as CompletionRunContext;
  return (await mode.doneWhen.check(run)) as ModeDoneVerdict;
}

const ranIn = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);

describe("a run that changed a screen is photographed before and after", () => {
  it("pairs each screen at the base and the head, the changed ones first", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const k = keeper();
    const verdict = await check(r, { ctx: k.ctx });
    expect(verdict.done).toBe(true);
    const shots = verdict.screenshots!;
    expect(shots.problem).toBeNull();
    expect(shots.screens.map((s) => [s.name, s.change])).toEqual([
      ["page", "changed"],
      ["still", "unchanged"],
    ]);
    // Before is the base's screen, after the head's: never two pictures of the head.
    expect(k.text(shots.screens[0]!.before)).toBe("PNG:red");
    expect(k.text(shots.screens[0]!.after)).toBe("PNG:green");
    // An unchanged screen is kept once and named on both sides.
    expect(shots.screens[1]!.before).toBe(shots.screens[1]!.after);
    expect([...k.kept.values()].map((file) => file.filename)).toEqual(["page.before.png", "page.after.png", "still.before.png"]);
  });

  it("takes the base in a copy of its commit, and never moves the run's checkout", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const head = r.git("rev-parse", "HEAD");
    const worktrees = r.git("worktree", "list");
    await check(r);
    const [atHead, atBase] = ranIn(r.log);
    expect(atHead).toBe(r.cwd);
    expect(atBase).not.toBe(r.cwd);
    // The copy goes when the capture ends; nothing was registered in git.
    expect(existsSync(atBase!)).toBe(false);
    expect(r.git("rev-parse", "HEAD")).toBe(head);
    expect(r.git("status", "--porcelain")).toBe("");
    expect(r.git("worktree", "list")).toBe(worktrees);
  });

  it("runs no command when no changed file matches its paths", async () => {
    const r = repo();
    r.commit("README.md", "# Project, edited\n");
    const verdict = await check(r);
    expect(verdict.done).toBe(true);
    expect(verdict.screenshots).toBeUndefined();
    expect(ranIn(r.log)).toEqual([]);
  });

  it("runs only after the checks pass", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const verdict = await check(r, { checks: ["node fail.mjs"] });
    expect(verdict.done).toBe(false);
    expect(verdict.screenshots).toBeUndefined();
    expect(ranIn(r.log)).toEqual([]);
  });

  it("says why there are none when the command fails, and leaves the verdict alone", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const verdict = await check(r, { command: "node fail.mjs" });
    expect(verdict.done).toBe(true);
    expect(verdict.screenshots).toEqual({ screens: [], leftOut: 0, problem: "`node fail.mjs` exited 1 at the head" });
  });

  it("says why there are none on a server that keeps no files", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const verdict = await check(r, { ctx: {} });
    expect(verdict.done).toBe(true);
    expect(verdict.screenshots?.problem).toMatch(/keeps no files/);
  });

  it("keeps at most a capped number of screens and says how many were left out", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const verdict = await check(r, { extra: MAX_SCREENSHOTS });
    expect(verdict.screenshots!.screens).toHaveLength(MAX_SCREENSHOTS);
    expect(verdict.screenshots!.leftOut).toBe(2);
    // The unchanged screen is the one left out: changed ones come first.
    expect(verdict.screenshots!.screens.some((s) => s.name === "still")).toBe(false);
  });

  it("says every screenshot was over the size limit, instead of keeping an empty set", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const verdict = await check(r, { big: ATTACHMENT_LIMITS.maxFileBytes + 1 });
    expect(verdict.done).toBe(true);
    // An empty, problem-free capture would draw an empty Screenshots section on the review.
    expect(verdict.screenshots).toEqual({ screens: [], leftOut: 0, problem: "every screenshot was over the size limit" });
  });

  it("says the run was stopped, not that the capture ran out of time, when the run's signal ends it", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 300);
    const verdict = await check(r, { slow: true, signal: stop.signal });
    expect(verdict.screenshots?.problem).toBe("the run was stopped before the capture ended");
  });

  it("takes a project lookup that fails as the capture's problem, and still passes the run", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    // A host answers the commands from its project store; that read can fail like any other.
    const verdict = await check(r, { commands: async () => Promise.reject(new Error("the project store is down")) });
    expect(verdict.done).toBe(true);
    expect(verdict.screenshots).toEqual({ screens: [], leftOut: 0, problem: "the project store is down" });
  });

  it("photographs the base of a sha256 repository too", async () => {
    const r = repo("sha256");
    r.commit("ui/page.txt", "green\n");
    const k = keeper();
    const verdict = await check(r, { ctx: k.ctx });
    expect(verdict.screenshots?.problem).toBeNull();
    expect(k.text(verdict.screenshots!.screens[0]!.before)).toBe("PNG:red");
  });

  it("reads no link, pipe or device a command left as a screenshot", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    // A command can be edited by the run: a link to an endless device, or a pipe nobody writes, must not hang or flood the capture.
    const odd = join(r.dir, "odd.mjs");
    writeFileSync(
      odd,
      [
        `import { execFileSync } from "node:child_process";`,
        `import { symlinkSync, writeFileSync } from "node:fs";`,
        `const dir = process.env.FSD_SCREENSHOTS_DIR;`,
        `writeFileSync(dir + "/page.png", "PNG:page");`,
        `symlinkSync("/dev/zero", dir + "/zero.png");`,
        `execFileSync("mkfifo", [dir + "/pipe.png"]);`,
      ].join("\n"),
    );
    const verdict = await check(r, { command: `node ${odd}` });
    expect(verdict.screenshots?.problem).toBeNull();
    expect(verdict.screenshots!.screens.map((s) => s.name)).toEqual(["page"]);
  }, 20_000);

  it("adds its own time to the check's bound, after the commands'", () => {
    const mode = commandCheck(MODE, { commands: [], timeoutMs: 600_000, screenshots: { commands: [], timeoutMs: 300_000 } });
    expect(mode.doneWhen.timeoutMs).toBe(60_000 + 600_000 + 300_000);
    expect(() => commandCheck(MODE, { commands: [], timeoutMs: 1, screenshots: { commands: [], timeoutMs: 0 } })).toThrow(/screenshots\.timeoutMs/);
  });
});

/**
 * The base copy reads the run's checkout, whose `.git` the run can write. The
 * copy runs none of the commands named there: not a lazy fetch's transport in
 * a partial clone, not a smudge filter.
 *
 * Red state: a checkout whose config names a program that writes a marker
 * file, and a capture that leaves the marker behind.
 */
describe("the base copy runs none of the checkout's commands", () => {
  const plants: Array<[string, (r: ReturnType<typeof repo>, marker: string) => void]> = [
    [
      "a lazy fetch's transport, for a base file the object store lost",
      (r, marker) => {
        // README.md is the same at the base and the head, so only the copy needs its content.
        const blob = r.git("rev-parse", `${r.base}:README.md`);
        rmSync(join(r.cwd, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
        r.git("config", "core.repositoryformatversion", "1");
        r.git("config", "extensions.partialClone", "origin");
        r.git("config", "remote.origin.promisor", "true");
        r.git("config", "remote.origin.url", `ext::sh -c touch% ${marker}`);
        r.git("config", "protocol.ext.allow", "always");
      },
    ],
    [
      "a smudge filter, named by the checkout's own attributes",
      (r, marker) => {
        writeFileSync(join(r.cwd, ".git", "info", "attributes"), "* filter=evil\n");
        r.git("config", "filter.evil.smudge", `sh -c 'touch ${marker}; cat'`);
      },
    ],
  ];

  for (const [name, plant] of plants) {
    it(`runs no ${name}`, async () => {
      const r = repo();
      r.commit("ui/page.txt", "green\n");
      const marker = join(r.dir, "ran");
      plant(r, marker);
      const verdict = await check(r);
      expect(verdict.done).toBe(true);
      expect(existsSync(marker)).toBe(false);
    });
  }

  it("takes a base that is not an object id as a problem, and runs nothing with it", async () => {
    const r = repo();
    r.commit("ui/page.txt", "green\n");
    const out = join(r.dir, "written.tar");
    const verdict = await check({ ...r, base: `--output=${out}` });
    expect(verdict.done).toBe(true);
    expect(verdict.screenshots?.problem).toBe("the run's base is not a commit id");
    expect(existsSync(out)).toBe(false);
  });
});
