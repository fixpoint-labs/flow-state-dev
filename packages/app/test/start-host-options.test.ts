// FIX-3180 (agreed with FIX-3151 for FIX-3169): what `start` hands the host. An app names its own
// port, which `--port` still overrides; and a start whose runtime fails leaves a record the next
// start's Settings screen shows.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AppHostOptions } from "../src/host/server/serve-host";
import { useSandbox } from "./helpers";

let given: AppHostOptions | undefined;
/** What the host throws when it runs, as serve() would refuse a bind; `undefined` serves. */
let hostThrows: Error | undefined;
vi.mock("../src/host/server/serve-host", () => ({
  DEFAULT_HOST: "127.0.0.1",
  runAppHost: async (options: AppHostOptions) => {
    given = options;
    if (hostThrows !== undefined) throw hostThrows;
    return { url: "", devtoolUrl: undefined, exited: Promise.resolve(0), close: async () => {} };
  },
}));

// The launch environment `start` reads its sign-in from, set per test.
let launched: Record<string, string> = {};
vi.mock("../src/keys", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/keys")>()), launchEnv: () => launched }));

// What a restart parent hands this process over IPC, set per test; `undefined`: no parent with a sign-in.
let handed: { key: string; hash: string } | undefined;
vi.mock("../src/host/server/restart-parent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/host/server/restart-parent")>()),
  signInFromParent: async () => handed,
}));

const { createAppCli } = await import("../src/host/cli/cli");
const { hashPassword } = await import("@flow-state-dev/node/sign-in");
const { readLastFailure } = await import("../src/host/server/last-failure");

const box = useSandbox();
const kit = { kitName: "note-app", configSchema: z.object({}) };
const io = () => ({ cwd: box.root, write: () => {} });

beforeEach(() => {
  given = undefined;
  hostThrows = undefined;
  launched = {};
  handed = undefined;
});

describe("start's port", () => {
  it("is the app's defaultPort when --port names none", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, defaultPort: 4520, start: vi.fn() }).run(["start", box.root], io());
    expect(given?.port).toBe(4520);
  });

  it("is --port's when given, over defaultPort", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, defaultPort: 4520, start: vi.fn() }).run(["start", box.root, "--port", "4999"], io());
    expect(given?.port).toBe(4999);
  });

  it("is a free one (0) with neither", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: vi.fn() }).run(["start", box.root], io());
    expect(given?.port).toBe(0);
  });
});

describe("a start that fails", () => {
  it("records what failed, and when, in the app's data folder", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const start = () => {
      throw new Error("the start hook threw on purpose");
    };
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start }).run(["start", box.root], io());
    await expect(given!.runtime({ afterRestart: false, recovering: false })).rejects.toThrow("on purpose");
    const failure = readLastFailure(join(box.root, ".flow-state", "data", "note-app"));
    expect(failure?.message).toContain("the start hook threw on purpose");
    expect(Number.isNaN(Date.parse(failure!.at))).toBe(false);
  });
});

describe("start's pages and host", () => {
  it("hands the host the app's page meta, read when start runs", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, pageMeta: () => ({ "note-app-mark": "1" }), start: vi.fn() }).run(["start", box.root], io());
    expect(given?.pageMeta).toEqual({ "note-app-mark": "1" });
  });

  // The page names its user in every per-user route. Without the user the runtime declares, it
  // falls back to the DevTool's default and the server refuses each of those routes as another's.
  it("hands the host the user the app's FlowState declares for its pages", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const flowState = {
      meta: { devtool: { userId: "you" } },
      getRuntime: async () => ({ registry: { list: () => [] } }),
      dispose: async () => {},
    };
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: () => flowState as never }).run(["start", box.root], io());
    const runtime = await given!.runtime({ afterRestart: false, recovering: false });
    expect(runtime.devtoolConfig).toEqual({ userId: "you" });
  });
});

// FIX-3198 D1/D2: off loopback a kit app needs the host's sign-in, turned on by `<APP>_PASSWORD_HASH`
// in the launch environment, and no resolver of its own gets it around that.
describe("start's sign-in", () => {
  const HASH = hashPassword("correct horse battery");
  const run = async (args: string[]) => {
    const lines: string[] = [];
    const code = await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: vi.fn() }).run(["start", box.root, ...args], { cwd: box.root, write: (line) => lines.push(line) });
    return { code, out: lines.join("\n") };
  };
  beforeEach(() => box.plant(box.root, { ".flow-state/settings.json": "{}" }));

  it("refuses a host that isn't loopback with no hash, before anything listens, naming the variable and the command", async () => {
    for (const host of ["0.0.0.0", "::", "192.0.2.10"]) {
      const { code, out } = await run(["--host", host]);
      expect(code).toBe(2);
      expect(given).toBeUndefined();
      expect(out).toContain("NOTE_APP_PASSWORD_HASH");
      expect(out).toContain("note-app hash-password");
    }
  });

  // What opens the DevTool's debug reads: behind a sign-in, a loopback server may still be one others reach through a proxy.
  it("tells the app it is local on loopback alone, never with a sign-in or a trusted proxy", async () => {
    const local = async (env: Record<string, string>) => {
      launched = env;
      let answered: boolean | undefined;
      const start = (opened: { local: boolean }) => {
        answered = opened.local;
        throw new Error("read enough");
      };
      await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start }).run(["start", box.root], io());
      await expect(given!.runtime({ afterRestart: false, recovering: false })).rejects.toThrow("read enough");
      return answered;
    };
    expect(await local({})).toBe(true);
    expect(await local({ NOTE_APP_PASSWORD_HASH: HASH })).toBe(false);
    expect(await local({ NOTE_APP_TRUST_PROXY: "1" })).toBe(false);
  });

  it("serves loopback with no hash and no sign-in", async () => {
    expect((await run([])).code).toBe(0);
    expect(given?.signIn).toBeUndefined();
    expect((await run(["--host", "127.0.0.1"])).code).toBe(0);
    expect(given?.host).toBe("127.0.0.1");
    expect(given?.signIn).toBeUndefined();
  });

  it("turns the sign-in on with a hash, on loopback too, with one cookie per folder", async () => {
    launched = { NOTE_APP_PASSWORD_HASH: HASH };
    expect((await run([])).code).toBe(0);
    expect(given?.signIn?.passwordHash()).toBe(HASH);
    expect(given?.signIn?.name).toBe("note-app");
    expect(given?.signIn?.cookie).toMatch(/^note-app_session_[0-9a-f]{12}$/);
    const cookie = given?.signIn?.cookie;
    box.plant(join(box.root, "other"), { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: vi.fn() }).run(["start", join(box.root, "other")], io());
    expect(given?.signIn?.cookie).not.toBe(cookie);
  });

  it("off loopback with a hash, refuses plain HTTP unless the operator says HTTPS is in front or allows it", async () => {
    launched = { NOTE_APP_PASSWORD_HASH: HASH };
    const refused = await run(["--host", "0.0.0.0"]);
    expect(refused.code).toBe(2);
    expect(given).toBeUndefined();
    expect(refused.out).toContain("NOTE_APP_SECURE_COOKIE=1");
    launched = { NOTE_APP_PASSWORD_HASH: HASH, NOTE_APP_SECURE_COOKIE: "1", NOTE_APP_TRUST_PROXY: "1" };
    expect((await run(["--host", "0.0.0.0"])).code).toBe(0);
    expect(given?.host).toBe("0.0.0.0");
    expect(given?.signIn).toMatchObject({ secureCookie: true, trustProxy: true });
    expect(given?.allowUnauthenticated).toBeUndefined();
    launched = { NOTE_APP_PASSWORD_HASH: HASH, NOTE_APP_ALLOW_HTTP: "1" };
    expect((await run(["--host", "0.0.0.0"])).code).toBe(0);
    expect(given?.signIn).toMatchObject({ secureCookie: false, trustProxy: false });
  });

  it("refuses a hash that doesn't read, on any host", async () => {
    launched = { NOTE_APP_PASSWORD_HASH: "hunter2" };
    const { code, out } = await run([]);
    expect(code).toBe(2);
    expect(given).toBeUndefined();
    expect(out).toContain("NOTE_APP_PASSWORD_HASH");
  });

  it("never reads the variables from a folder .env", async () => {
    box.plant(box.root, { ".flow-state/.env": `NOTE_APP_PASSWORD_HASH=${HASH}\nNOTE_APP_ALLOW_HTTP=1\n` });
    process.env.NOTE_APP_PASSWORD_HASH = HASH;
    try {
      const { code } = await run(["--host", "0.0.0.0"]);
      expect(code).toBe(2);
      expect(given).toBeUndefined();
    } finally {
      delete process.env.NOTE_APP_PASSWORD_HASH;
    }
  });

  it("behind the sign-in, still refuses (exit 2) a flow serve()'s guard refuses, naming it", async () => {
    launched = { NOTE_APP_PASSWORD_HASH: HASH, NOTE_APP_ALLOW_HTTP: "1" };
    const { AppHostError } = await import("../src/host/server/host-error");
    hostThrows = new AppHostError('Refusing to bind 0.0.0.0: flow "notes" has no authentication configured, so …');
    const { code, out } = await run(["--host", "0.0.0.0"]);
    expect(given?.signIn).toBeDefined();
    expect(given?.allowUnauthenticated).toBeUndefined();
    expect(code).toBe(2);
    expect(out).toContain('flow "notes" has no authentication configured');
    // Any other failure keeps its own code.
    hostThrows = new AppHostError("listen EADDRINUSE");
    expect((await run(["--host", "0.0.0.0"])).code).toBe(3);
  });

  // FIX-3188 (FIX-3151 D8): a coding run is started from the serving process, so it must not inherit the hash.
  it("takes the hash out of the environment before the host starts a child, and still signs in with it", async () => {
    launched = { NOTE_APP_PASSWORD_HASH: HASH };
    process.env.NOTE_APP_PASSWORD_HASH = HASH;
    try {
      expect((await run([])).code).toBe(0);
      expect(process.env.NOTE_APP_PASSWORD_HASH).toBeUndefined();
      expect(given?.signIn?.passwordHash()).toBe(HASH);
    } finally {
      delete process.env.NOTE_APP_PASSWORD_HASH;
    }
  });

  it("in a restart child, signs in with the hash its parent handed it, none in its environment", async () => {
    handed = { key: "the-parents-key", hash: HASH };
    const { code } = await run(["--host", "0.0.0.0"]);
    expect(code).toBe(2);
    expect(given).toBeUndefined();
    launched = { NOTE_APP_ALLOW_HTTP: "1" };
    expect((await run(["--host", "0.0.0.0"])).code).toBe(0);
    expect(given?.signIn?.passwordHash()).toBe(HASH);
  });

  it("names the sign-in page with signInName, for the folder it serves; the app's name without it", async () => {
    launched = { NOTE_APP_PASSWORD_HASH: HASH };
    expect((await run([])).code).toBe(0);
    expect(given?.signIn?.name).toBe("note-app");
    const named = await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: vi.fn(), signInName: async (root) => `Team at ${root}` }).run(["start", box.root], io());
    expect(named).toBe(0);
    expect(given?.signIn?.name).toBe(`Team at ${box.root}`);
  });

  // A page offers Sign out only behind the sign-in: the meta is how it knows, for every kit app.
  it("marks every page with <app>-sign-in, and says sessions end when the command stops, only with the sign-in on", async () => {
    const off = await run([]);
    expect(off.code).toBe(0);
    expect(given?.pageMeta).toEqual({});
    expect(given?.banner?.join("\n")).not.toContain("Sign-in");
    launched = { NOTE_APP_PASSWORD_HASH: HASH };
    expect((await run([])).code).toBe(0);
    expect(given?.pageMeta).toEqual({ "note-app-sign-in": "1" });
    expect(given?.banner).toContain("Sign-in: on. Sessions end when this command stops.");
  });

  it("on loopback with the sign-in on, says once at start how to serve behind a proxy, unless the operator did", async () => {
    const notice = (banner: readonly string[] | undefined) => (banner ?? []).filter((line) => line.includes("NOTE_APP_TRUST_PROXY=1"));
    launched = { NOTE_APP_PASSWORD_HASH: HASH };
    expect((await run([])).code).toBe(0);
    expect(notice(given?.banner)).toHaveLength(1);
    launched = { NOTE_APP_PASSWORD_HASH: HASH, NOTE_APP_TRUST_PROXY: "1" };
    expect((await run([])).code).toBe(0);
    expect(notice(given?.banner)).toHaveLength(0);
  });

  it("refuses loopbackOnly by name: it is gone", () => {
    const options = { app: "note-app", kit, defaultFolder: box.root, start: vi.fn(), loopbackOnly: { hint: "x" } };
    expect(() => createAppCli(options as Parameters<typeof createAppCli>[0])).toThrow(/loopbackOnly.*NOTE_APP_PASSWORD_HASH/);
  });
});

// A home directory under git (dotfiles): `start` refuses before the host runs or anything is
// written, as `init` does, so no `.flow-state/data/`, `.gitignore` or `last-failure.json` appears.
describe("start in the repository that holds $HOME", () => {
  it("refuses with gitRepository, and writes nothing in the folder", async () => {
    execFileSync("git", ["init", "-q", box.home]);
    const folder = join(box.home, "NoteApp");
    box.plant(folder, { ".flow-state/settings.json": "{}" });
    const files = () => readdirSync(folder, { recursive: true, encoding: "utf8" }).map((file) => relative(folder, join(folder, file))).sort();
    const before = files();
    const lines: string[] = [];
    const code = await createAppCli({ app: "note-app", kit, defaultFolder: folder, gitRepository: true, start: vi.fn() }).run(["start", folder], { cwd: box.root, write: (line) => lines.push(line) });
    // Were the host handed the runtime, it would run it: run it as the host would, so any write it makes shows.
    await given?.runtime({ afterRestart: false, recovering: false }).catch(() => {});
    expect(files()).toEqual(before);
    expect(given).toBeUndefined();
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain(`git init ${folder}`);
  });
});

// FIX-3258 D1: `gitRepository` never refuses a start for want of git. With no git and no .git at or
// above the folder, `start` goes on; with no git that runs and a .git above, it refuses, writing nothing.
describe("start with gitRepository and no git", () => {
  const files = (folder: string) => readdirSync(folder, { recursive: true, encoding: "utf8" }).sort();
  async function startWithout(git: "none" | "stub") {
    const folder = join(box.root, "team");
    box.plant(folder, { ".flow-state/settings.json": "{}" });
    if (git === "stub") {
      box.plant(join(box.home, "bin"), { git: "#!/bin/sh\nexit 1\n" });
      chmodSync(join(box.home, "bin", "git"), 0o755);
    }
    vi.stubEnv("PATH", git === "stub" ? join(box.home, "bin") : "");
    const lines: string[] = [];
    const code = await createAppCli({ app: "note-app", kit, defaultFolder: folder, gitRepository: true, start: vi.fn() }).run(["start", folder], { cwd: box.root, write: (line) => lines.push(line) });
    return { folder, code, said: lines.join("\n") };
  }

  it("goes on when no .git is at or above the folder", async () => {
    const { code } = await startWithout("none");
    expect(code).toBe(0);
    expect(given).toBeDefined();
  });

  it("refuses, writing nothing, when git doesn't run and a .git is above the folder, naming git", async () => {
    mkdirSync(join(box.root, ".git"));
    const folder = join(box.root, "team");
    box.plant(folder, { ".flow-state/settings.json": "{}" });
    const before = files(folder);
    const { code, said } = await startWithout("stub");
    await given?.runtime({ afterRestart: false, recovering: false }).catch(() => {});
    expect(given).toBeUndefined();
    expect(code).toBe(1);
    expect(files(folder)).toEqual(before);
    expect(said).toContain(`git isn't installed, or doesn't run, and ${join(box.root, ".git")}`);
  });
});

// FIX-3258: the app's notices about the folder start opened are in the banner, once.
describe("start's banner", () => {
  it("carries the app's notices for the folder", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const notices = vi.fn(async () => ["Sharing is off: no account. Sign in and restart."]);
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, notices, start: vi.fn() }).run(["start", box.root], io());
    expect(notices).toHaveBeenCalledWith(box.root);
    expect(given?.banner).toContain("Sharing is off: no account. Sign in and restart.");
  });
});

// FIX-3227: `start` has the host make the start secret into the app's data root, and hands the
// secret a child was given, with whether git may be staged, to the admin flow it serves.
describe("start's secret", () => {
  /** The admin flow the app's start hook built over the opened folder, served in process. */
  async function served(args: string[] = [], startSecret: string | undefined = "handed-secret") {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    const { createFlowState, createInProcessFetch } = await import("@flow-state-dev/engine");
    const { createClient, viewRef } = await import("@flow-state-dev/client");
    const contract = await import("../src/admin/contract");
    let state: ReturnType<typeof createFlowState> | undefined;
    await createAppCli({
      app: "note-app",
      kit,
      defaultFolder: box.root,
      start: (opened) => {
        const admin = opened.admin({ operator: "op" });
        state = createFlowState({ flows: [...admin.flows], adapters: [admin.adapter], resolvePrincipal: () => ({ userId: "op", orgId: "org" }) });
        return state as never;
      },
    }).run(["start", box.root, ...args], io());
    await given!.runtime({ afterRestart: false, recovering: false, ...(startSecret === undefined ? {} : { startSecret }) }).catch(() => undefined);
    const fetcher = createInProcessFetch(state as never) as unknown as typeof fetch;
    const as = (secret: string | null) =>
      createClient({ userId: "op", baseUrl: "", fetcher: (input, init) => {
        const headers = new Headers(init?.headers);
        if (secret !== null) headers.set(contract.APP_START_SECRET_HEADER, secret);
        return fetcher(input, { ...init, headers });
      } });
    const preview = async (secret: string | null) => {
      const flow = as(secret).flow(contract.APP_ADMIN_GUARDED_FLOW);
      try {
        const { id } = await flow.createSession();
        return (await (await flow.send(contract.APP_PLUGIN_PREVIEW as never, {} as never, { sessionId: id })).result()).status;
      } catch {
        return "refused";
      }
    };
    const canStageGit = async () => ((await as(null).view(viewRef(contract.APP_ADMIN_FLOW, contract.APP_ADMIN_SETTINGS_VIEW))).value as { canStageGit: boolean }).canStageGit;
    /** The status a key write answers: 400 is past the sign-in and the secret (this folder isn't trusted), 401 is refused by them. */
    const setKey = async (secret: string | null) =>
      (await fetcher(contract.APP_ADMIN_KEYS_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", ...(secret === null ? {} : { [contract.APP_START_SECRET_HEADER]: secret }) },
        body: JSON.stringify({ keys: { OPENAI_API_KEY: "sk-test" } }),
      })).status;
    return { preview, canStageGit, setKey, dispose: () => state!.dispose() };
  }

  it("is written to the app's data root, where the host makes it", async () => {
    box.plant(box.root, { ".flow-state/settings.json": "{}" });
    await createAppCli({ app: "note-app", kit, defaultFolder: box.root, start: vi.fn() }).run(["start", box.root], io());
    expect(given?.startSecret?.file()).toBe(join(box.root, ".flow-state", "data", "note-app", "start-secret"));
  });

  it("reaches the admin flow: a guarded action takes the handed secret, and nothing else", async () => {
    const app = await served();
    expect(await app.preview("handed-secret")).toBe("completed");
    expect(await app.preview("another")).toBe("refused");
    expect(await app.preview(null)).toBe("refused");
    await app.dispose();
  });

  it("guards a key write with no password set, and leaves it to the sign-in with one", async () => {
    const open = await served();
    expect(await open.setKey(null)).toBe(401);
    expect(await open.setKey("handed-secret")).toBe(400);
    await open.dispose();
    launched = { NOTE_APP_PASSWORD_HASH: await hashPassword("a long enough password") };
    const signedIn = await served();
    expect(await signedIn.setKey(null)).toBe(400);
    await signedIn.dispose();
  });

  it("offers git only on loopback, for one person, with no trusted proxy", async () => {
    const local = await served();
    expect(await local.canStageGit()).toBe(true);
    await local.dispose();
    launched = { NOTE_APP_TRUST_PROXY: "1" };
    const proxied = await served();
    expect(await proxied.canStageGit()).toBe(false);
    await proxied.dispose();
  });
});
