/**
 * The level on the place (FIX-2997), and the host's commit a contained run's
 * turn needs.
 *
 * A place records how far a run in it reaches: the request's level, else the
 * host's default, else none. A contained run can't commit (git's directory is
 * outside the place), so the host commits for it: `commitTurn` stages the
 * turn's changes and commits them with git's own ignore rules, pinned to the
 * git directory recorded at provision, with nothing in the shared config that
 * names a program obeyed. A worktree whose `.git` file was pointed elsewhere
 * is refused.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localWorkspaceHost, WorkspaceRefusedError, type WorkspacePlace } from "../src/local-host";
import { commitTurn } from "../src/turn-commit";
import { createRemote, git, tempDir, type Remote } from "./git-fixtures";

let root: string;
let repo: string;
let remote: Remote;

beforeEach(() => {
  root = tempDir("host");
  remote = createRemote("marker A");
  repo = join(tempDir("local"), "repo");
  git(join(repo, ".."), "clone", "-q", remote.bare, repo);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const source = () => ({ kind: "repo" as const, repo });

async function provisioned(options: { hostAccess?: "contained" | "full"; requestAccess?: "read-only" | "contained" | "full" } = {}): Promise<WorkspacePlace> {
  const host = localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [repo],
    source,
    ...(options.hostAccess === undefined ? {} : { access: options.hostAccess }),
  });
  return await host.provision(source(), {
    place: ["run-1"],
    branch: "task-1",
    ...(options.requestAccess === undefined ? {} : { access: options.requestAccess }),
  });
}

describe("the level on the place", () => {
  it("is the request's, else the host's, else none", async () => {
    expect((await provisioned()).access).toBeNull();
    rmSync(root, { recursive: true, force: true });
    expect((await provisioned({ hostAccess: "contained" })).access).toBe("contained");
    rmSync(root, { recursive: true, force: true });
    expect((await provisioned({ hostAccess: "full", requestAccess: "read-only" })).access).toBe("read-only");
  });

  it("records the git directory the worktree was made with", async () => {
    const place = await provisioned();
    expect(place.repo?.gitDir).toBe(git(place.cwd, "rev-parse", "--absolute-git-dir"));
    // Outside the place: the reason a contained run can't commit.
    expect(place.repo!.gitDir!.startsWith(place.cwd)).toBe(false);
  });
});

describe("the host's commit for a turn", () => {
  it("commits what the turn changed, once, with the task named", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    const before = git(place.cwd, "rev-parse", "HEAD");
    writeFileSync(join(place.cwd, "inside.txt"), "made by the run\n");
    const made = await commitTurn(place, { message: "Turn of task t-1: add inside.txt" });
    expect(made.commit).not.toBeNull();
    expect(git(place.cwd, "rev-parse", "HEAD")).toBe(made.commit);
    expect(git(place.cwd, "rev-parse", "HEAD~1")).toBe(before);
    expect(git(place.cwd, "log", "-1", "--format=%s")).toBe("Turn of task t-1: add inside.txt");
    expect(git(place.cwd, "status", "--porcelain")).toBe("");
  });

  it("commits as the host author when the host's git names an email but no name", async () => {
    const global = join(tempDir("config"), "gitconfig");
    writeFileSync(global, "[user]\n\temail = host-user@example.com\n");
    vi.stubEnv("GIT_CONFIG_GLOBAL", global);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const name of ["GIT_CONFIG_COUNT", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "EMAIL"]) vi.stubEnv(name, undefined);
    try {
      const place = await provisioned({ hostAccess: "contained" });
      writeFileSync(join(place.cwd, "inside.txt"), "made by the run\n");
      await commitTurn(place, { message: "email only" });
      expect(git(place.cwd, "log", "-1", "--format=%an <%ae>")).toBe("fsdev host <host@fsdev.invalid>");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("commits nothing for a turn that changed nothing", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    const before = git(place.cwd, "rev-parse", "HEAD");
    expect((await commitTurn(place, { message: "nothing" })).commit).toBeNull();
    expect(git(place.cwd, "rev-parse", "HEAD")).toBe(before);
  });

  it("leaves out what git ignores", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    writeFileSync(join(place.cwd, ".gitignore"), "scratch/\n");
    git(place.cwd, "add", ".gitignore");
    git(place.cwd, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "ignore scratch");
    mkdirSync(join(place.cwd, "scratch"));
    writeFileSync(join(place.cwd, "scratch", "tmp.txt"), "x\n");
    writeFileSync(join(place.cwd, "kept.txt"), "kept\n");
    await commitTurn(place, { message: "kept" });
    expect(git(place.cwd, "show", "--name-only", "--format=", "HEAD").trim().split("\n")).toEqual(["kept.txt"]);
  });

  it("runs no program the shared config names: no hook, no clean filter, no fsmonitor", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    // A run elsewhere on the host can write the shared clone's config and hooks.
    const marker = join(tempDir("marker"), "ran");
    const program = `sh -c 'touch ${marker}; cat'`;
    git(repo, "config", "filter.evil.clean", program);
    git(repo, "config", "filter.evil.smudge", program);
    git(repo, "config", "core.fsmonitor", `sh -c 'touch ${marker}'`);
    const hooks = git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir");
    writeFileSync(join(hooks, "hooks", "pre-commit"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    writeFileSync(join(hooks, "hooks", "post-commit"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    writeFileSync(join(place.cwd, ".gitattributes"), "*.txt filter=evil\n");
    writeFileSync(join(place.cwd, "inside.txt"), "made by the run\n");

    const made = await commitTurn(place, { message: "filtered" });

    expect(made.commit).not.toBeNull();
    expect(existsSync(marker)).toBe(false);
    expect(git(place.cwd, "show", "HEAD:inside.txt")).toBe("made by the run");
  });

  it("runs no filter the run's attributes pick, even one the host's own config names", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    const marker = join(tempDir("marker"), "ran");
    const globalConfig = join(tempDir("global"), "gitconfig");
    // A host filter, as Git LFS sets one: global, and required.
    writeFileSync(globalConfig, `[filter "hostf"]\n\tclean = sh -c 'touch ${marker}; cat'\n\tprocess = sh -c 'touch ${marker}'\n\trequired = true\n`);
    writeFileSync(join(place.cwd, ".gitattributes"), "*.txt filter=hostf\n");
    writeFileSync(join(place.cwd, "inside.txt"), "made by the run\n");
    const before = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = globalConfig;
    try {
      const made = await commitTurn(place, { message: "host filter" });
      expect(made.commit).not.toBeNull();
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = before;
    }
    expect(existsSync(marker)).toBe(false);
    expect(git(place.cwd, "show", "HEAD:inside.txt")).toBe("made by the run");
  });

  it("runs no program a run planted in a submodule, and leaves the submodule out", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    const library = tempDir("library");
    git(library, "init", "-q");
    writeFileSync(join(library, "a.txt"), "a\n");
    git(library, "add", ".");
    git(library, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "library");
    git(place.cwd, "-c", "protocol.file.allow=always", "submodule", "add", "-q", library, "lib");
    git(place.cwd, "-c", "user.email=a@b", "-c", "user.name=a", "commit", "-qm", "add lib");
    // The run copies the submodule's git directory into the place, points the
    // submodule's .git file at it, and names a program there.
    const marker = join(tempDir("marker"), "ran");
    const program = `sh -c 'touch ${marker}; cat'`;
    const planted = join(place.cwd, ".planted");
    const moduleDir = git(join(place.cwd, "lib"), "rev-parse", "--absolute-git-dir");
    git(place.cwd, "clone", "-q", "--bare", moduleDir, planted);
    git(planted, "config", "core.bare", "false");
    git(planted, "config", "core.worktree", join(place.cwd, "lib"));
    git(planted, "config", "filter.evil.clean", program);
    git(planted, "config", "core.fsmonitor", `sh -c 'touch ${marker}'`);
    writeFileSync(join(place.cwd, "lib", ".git"), `gitdir: ${planted}\n`);
    git(join(place.cwd, "lib"), "-c", "filter.evil.clean=cat", "-c", "core.fsmonitor=false", "read-tree", "HEAD");
    writeFileSync(join(place.cwd, "lib", ".gitattributes"), "* filter=evil\n");
    // Same size as the file it replaces, so git must read its content to tell.
    writeFileSync(join(place.cwd, "lib", "a.txt"), "b\n");
    writeFileSync(join(place.cwd, ".gitmodules"), `[submodule "lib"]\n\tpath = lib\n\turl = ${library}\n\tupdate = !${program}\n`);
    writeFileSync(join(place.cwd, "inside.txt"), "made by the run\n");

    const made = await commitTurn(place, { message: "planted" });

    expect(made.commit).not.toBeNull();
    expect(existsSync(marker)).toBe(false);
    expect(git(place.cwd, "show", "HEAD:inside.txt")).toBe("made by the run");
    expect(git(place.cwd, "show", "--name-only", "--format=", "HEAD").trim().split("\n")).not.toContain("lib");
  });

  it("refuses a worktree whose .git file was pointed at another repository", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    const other = tempDir("other");
    git(other, "init", "-q");
    writeFileSync(join(place.cwd, ".git"), `gitdir: ${join(other, ".git")}\n`);
    writeFileSync(join(place.cwd, "inside.txt"), "made by the run\n");

    await expect(commitTurn(place, { message: "moved" })).rejects.toBeInstanceOf(WorkspaceRefusedError);
    // Nothing reached the other repository.
    expect(() => git(other, "rev-parse", "HEAD")).toThrow();
    expect(readFileSync(join(place.cwd, ".git"), "utf8")).toContain(other);
  });

  it("refuses a place with no git directory recorded, as a record from before it was kept", async () => {
    const place = await provisioned({ hostAccess: "contained" });
    const { gitDir: _gone, ...repoRecord } = place.repo!;
    await expect(commitTurn({ ...place, repo: repoRecord }, { message: "legacy" })).rejects.toBeInstanceOf(WorkspaceRefusedError);
  });
});
