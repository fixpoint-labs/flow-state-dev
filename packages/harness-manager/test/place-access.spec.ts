/**
 * The level a coding run is fed comes from its place (FIX-2997): the
 * narrowest of the place's level, the harness value's own and the turn's ask,
 * where a turn's `full` narrows nothing. A level the harness doesn't list gets
 * no run, and the task says why. Under `contained` the run can't commit (git's
 * directory is outside the place), so the manager commits the turn's changes
 * itself before it reads the run's commits, and the task settles.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CONVERSATIONS, claimHost, cleanUpHosts, messageOf } from "./claim-host";

afterAll(() => cleanUpHosts());

const AT = { ledgerId: CONVERSATIONS, partition: "conv-a" } as const;
type Lab = ReturnType<typeof claimHost>;

async function filed(options: Parameters<typeof claimHost>[0]): Promise<Lab> {
  const lab = claimHost(options);
  await lab.seed({ ...AT, id: "t1", goal: "add inside.txt", input: {} });
  return lab;
}
const attempt = async (lab: Lab) => (await lab.runAttempt(CONVERSATIONS, "t1", "conv-a")).result as { error?: unknown; items?: unknown[] };
const taskOf = (lab: Lab) => lab.row(CONVERSATIONS, "t1", "conv-a");
const gitIn = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const said = (result: { items?: unknown[] }) => JSON.stringify(result.items ?? []);

describe("the level a coding run is fed", () => {
  it("is nothing on a place that sets none: the turn's full narrows nothing, so the harness keeps its own options", async () => {
    const lab = await filed({ mode: "claim" });
    await attempt(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined]);
  }, 60_000);

  it("is the place's level, full included", async () => {
    for (const access of ["full", "read-only"] as const) {
      const lab = await filed({ mode: "claim", access });
      await attempt(lab);
      expect(lab.seen.map((seen) => seen.access)).toEqual([access]);
    }
  }, 60_000);

  it("is narrowed by the harness value's own level, never widened by it", async () => {
    const narrowed = await filed({ mode: "claim", access: "full", manager: { harnessAccess: "contained" } });
    await attempt(narrowed);
    expect(narrowed.seen.map((seen) => seen.access)).toEqual(["contained"]);

    const unset = await filed({ mode: "claim", manager: { harnessAccess: "contained" } });
    await attempt(unset);
    expect(unset.seen.map((seen) => seen.access)).toEqual(["contained"]);

    const ceiling = await filed({ mode: "claim", access: "read-only", manager: { harnessAccess: "full" } });
    await attempt(ceiling);
    expect(ceiling.seen.map((seen) => seen.access)).toEqual(["read-only"]);
  }, 60_000);

  it("gets no run when the harness doesn't list it, and the task says which level and which harness", async () => {
    const lab = await filed({ mode: "claim", access: "contained", enforcesAccess: ["read-only", "full"], manager: { harnessLabel: "Stub" } });
    const result = await attempt(lab);
    expect(lab.seen).toHaveLength(0);
    const settled = await taskOf(lab);
    expect(settled.status).not.toBe("queued");
    const why = `${messageOf(result.error)} ${said(result)} ${JSON.stringify(settled)}`;
    expect(why).toContain("contained");
    expect(why).toContain("Stub");
  }, 60_000);
});

describe("a contained coding run's turn", () => {
  it("is told the host commits, and the manager commits its changes so the task settles", async () => {
    const lab = await filed({ mode: "claim", access: "contained", script: [{ writes: { "inside.txt": "made by the run\n" } }] });
    const result = await attempt(lab);
    expect(result.error, messageOf(result.error)).toBeUndefined();
    expect(lab.seen.map((seen) => seen.access)).toEqual(["contained"]);
    expect(lab.seen[0]!.prompt).toMatch(/host commits/i);
    const cwd = lab.seen[0]!.cwd;
    // The branch gained the host's commit, naming the task; nothing is left uncommitted.
    expect(gitIn(cwd, "show", "HEAD:inside.txt")).toBe("made by the run");
    expect(gitIn(cwd, "log", "-1", "--format=%B")).toContain("t1");
    expect(gitIn(cwd, "status", "--porcelain")).toBe("");
    const settled = await taskOf(lab);
    expect(settled.status).toBe("done");
    expect(settled.output).toMatchObject({ commits: 1 });
  }, 60_000);

  // A coding tool's hooks rewrite its own folder as the run starts: swept into the commit, they land on the user's pull request.
  it("commits the run's files and leaves a coding tool's own folder uncommitted", async () => {
    const lab = await filed({ mode: "claim", access: "contained", script: [{ writes: { "inside.txt": "made by the run\n", ".claude/settings.json": "{}\n" } }] });
    await attempt(lab);
    const cwd = lab.seen[0]!.cwd;
    expect(gitIn(cwd, "show", "--name-only", "--format=", "HEAD")).toBe("inside.txt");
    expect(gitIn(cwd, "status", "--porcelain", "--untracked-files=all")).toBe("?? .claude/settings.json");
  }, 60_000);

  it("commits nothing for a turn that changed nothing", async () => {
    const lab = await filed({ mode: "claim", access: "contained", script: [{}] });
    await attempt(lab);
    const cwd = lab.seen[0]!.cwd;
    expect(gitIn(cwd, "log", "-1", "--format=%s")).not.toContain("t1");
  }, 60_000);

  it("is not committed into another repository when the run pointed its .git file there", async () => {
    const other = join(claimHost({ mode: "claim" }).dir, "other");
    execFileSync("git", ["init", "-q", other]);
    const lab = await filed({
      mode: "claim",
      access: "contained",
      script: [
        {
          writes: { "inside.txt": "made by the run\n" },
          during: async () => {
            writeFileSync(join(lab.seen[0]!.cwd, ".git"), `gitdir: ${join(other, ".git")}\n`);
          },
        },
      ],
    });
    const result = await attempt(lab);
    expect(() => gitIn(other, "rev-parse", "HEAD")).toThrow();
    const settled = await taskOf(lab);
    expect(settled.status).not.toBe("done");
    expect(`${messageOf(result.error)} ${said(result)} ${JSON.stringify(settled)}`).toMatch(/git directory/);
  }, 60_000);

  it("on a place recorded before its git directory was, commits nothing, keeps the changes, and the task says why", async () => {
    const lab = await filed({
      mode: "claim",
      access: "contained",
      script: [{ writes: { "inside.txt": "made by the run\n" } }],
      // A place recorded before the git directory was kept with it.
      workspace: (host) => ({
        ...host,
        provision: async (...args: Parameters<typeof host.provision>) => {
          const place = await host.provision(...args);
          if (place.repo === undefined) return place;
          const { gitDir: _unrecorded, ...repo } = place.repo;
          return { ...place, repo };
        },
      }),
    });
    const result = await attempt(lab);
    const cwd = lab.seen[0]!.cwd;
    expect(gitIn(cwd, "status", "--porcelain")).toContain("inside.txt");
    const settled = await taskOf(lab);
    expect(settled.status).not.toBe("done");
    expect(`${messageOf(result.error)} ${said(result)} ${JSON.stringify(settled)}`).toMatch(/names no git directory/);
  }, 60_000);

  it("on a place that sets no level, the run's changes stay uncommitted, as before", async () => {
    const lab = await filed({ mode: "claim", script: [{ writes: { "inside.txt": "made by the run\n" } }] });
    await attempt(lab);
    const cwd = lab.seen[0]!.cwd;
    expect(gitIn(cwd, "status", "--porcelain")).toContain("inside.txt");
    expect(lab.seen[0]!.prompt).not.toMatch(/host commits/i);
  }, 60_000);
});
