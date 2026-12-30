// The window's side of `flow-state start` and `init` (FIX-3156): what it loads, when it leaves the
// page, how it stops the command, and the question it puts. Run against a stand-in command, since
// what's graded is the window's half; the app host's half is the app package's own tests.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LAUNCHER_ENV } from "@flow-state-dev/app/host";
import { initFolder, launchEnv, reportedPage, startServer, type RunningServer, type ServerState } from "../src/server";

const FAKE = fileURLToPath(new URL("./fixtures/fake-flow-state.mjs", import.meta.url));
let dir: string;
let running: RunningServer | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "workstation-desktop-"));
});
afterEach(async () => {
  await running?.stop();
  running = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const recorded = () =>
  readFileSync(join(dir, "log"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; !check(); ) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function start(plan: string, ports?: readonly number[]) {
  const states: ServerState[] = [];
  const env = { ...process.env, FAKE_PLAN: plan, FAKE_LOG: join(dir, "log"), ELECTRON_RUN_AS_NODE: "1" };
  running = await startServer({ node: process.execPath, command: FAKE, folder: join(dir, "team"), ports, env: launchEnv(env, [], delimiter), onChange: (state) => states.push(state) });
  return states;
}

describe("starting Workstation", () => {
  it("runs `start <folder> --port 0 --no-open` over the launcher channel, with none of Electron's variables", async () => {
    const states = await start("ready");
    await until(() => states.some((state) => state.status === "ready"));
    expect(recorded()[0]).toEqual({ argv: ["start", join(dir, "team"), "--port", "0", "--no-open"], launcher: "ipc", electron: null });
  });

  it("is ready only on a loopback page on the port reported", async () => {
    const states = await start("ready");
    await until(() => states.some((state) => state.status === "ready"));
    const ready = states.find((state) => state.status === "ready")!;
    expect(ready).toMatchObject({ origin: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) });
  });

  for (const plan of ["ready-elsewhere", "ready-other-port"]) {
    it(`never counts a report it must not load (${plan})`, async () => {
      const states = await start(plan);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(states.filter((state) => state.status === "ready")).toEqual([]);
    });
  }

  it("hands main the start secret beside the ready state, never in it: the app's own pages are sent the state", async () => {
    const secrets: Array<string | undefined> = [];
    const states: ServerState[] = [];
    const env = { ...process.env, FAKE_PLAN: "ready", FAKE_LOG: join(dir, "log"), FAKE_SECRET: "s3cret" };
    running = await startServer({ node: process.execPath, command: FAKE, folder: join(dir, "team"), env: launchEnv(env, [], delimiter), onChange: (state, secret) => (states.push(state), secrets.push(secret)) });
    await until(() => states.some((state) => state.status === "ready"));
    expect(secrets[states.findIndex((state) => state.status === "ready")]).toBe("s3cret");
    expect(JSON.stringify(states)).not.toContain("s3cret");
  });

  // FIX-3286: the browser keeps the page's choices by its address, port included.
  it("comes back on the address it had, so what the page remembers is still there", async () => {
    const readyAt = (states: ServerState[]) => states.flatMap((state) => (state.status === "ready" ? [state.origin] : []))[0];
    const first = await start("ready");
    await until(() => readyAt(first) !== undefined);
    const origin = readyAt(first)!;
    await running!.stop();
    const again = await start("ready", [Number(new URL(origin).port)]);
    await until(() => readyAt(again) !== undefined);
    expect(readyAt(again)).toBe(origin);
  });

  it("passes over a port another process holds: it opens on one that is free, and never on the holder's page", async () => {
    const holder = createServer((_req, res) => res.end("someone else"));
    const port = await new Promise<number>((resolve) => holder.listen(0, "127.0.0.1", () => resolve((holder.address() as { port: number }).port)));
    try {
      const states = await start("ready", [port]);
      await until(() => states.some((state) => state.status === "ready"));
      const ready = states.find((state) => state.status === "ready")!;
      expect((ready as { origin: string }).origin).not.toBe(`http://127.0.0.1:${port}`);
    } finally {
      holder.close();
    }
  });

  it("leaves the page when `start` reports a restart", async () => {
    const states = await start("restart");
    await until(() => states.at(-1)?.status === "restarting");
    expect(states.map((state) => state.status)).toEqual(["ready", "restarting"]);
  });

  it("shows why when `start` exits before it reports", async () => {
    const states = await start("exit-early");
    await until(() => states.at(-1)?.status === "stopped");
    expect(states.at(-1)).toMatchObject({ status: "stopped", code: 4 });
  });

  it("stops by closing the channel; `start` exits on its own", async () => {
    const states = await start("ready");
    await until(() => states.some((state) => state.status === "ready"));
    await running!.stop();
    expect(recorded().some((line) => line.closed === true)).toBe(true);
    // The page is left when the channel closes; the exit's own code comes after it.
    expect(states.map((state) => state.status).slice(-2)).toEqual(["stopping", "stopped"]);
    expect(states.at(-1)).toMatchObject({ status: "stopped", code: 0 });
  });
});

describe("the first run's trust question", () => {
  for (const yes of [true, false]) {
    it(`puts the question \`init\` sends, with what it said first, and sends back ${yes ? "yes" : "no"}`, async () => {
      const asked: Array<{ question: string; said: readonly string[] }> = [];
      const result = await initFolder({
        node: process.execPath,
        command: FAKE,
        folder: join(dir, "team"),
        env: { ...process.env, FAKE_LOG: join(dir, "log") },
        putQuestion: async (question, said) => (asked.push({ question, said }), yes),
      });
      expect(result.code).toBe(0);
      expect(asked).toEqual([{ question: expect.stringMatching(/^Trust this folder\?/), said: ["workstation folder: /x"] }]);
      expect(recorded().find((line) => "answer" in line)).toEqual({ answer: yes ? "yes" : "no" });
    });
  }
});

describe("reportedPage", () => {
  it("takes plain HTTP on loopback, on the reported port, and nothing else", () => {
    expect(reportedPage({ event: "ready", port: 4100, url: "http://127.0.0.1:4100/" })?.origin).toBe("http://127.0.0.1:4100");
    expect(reportedPage({ event: "ready", port: 4100, url: "http://[::1]:4100/" })?.origin).toBe("http://[::1]:4100");
    expect(reportedPage({ event: "ready", port: 4100, url: "http://127.0.0.1:4101/" })).toBeUndefined();
    expect(reportedPage({ event: "ready", port: 4100, url: "https://127.0.0.1:4100/" })).toBeUndefined();
    expect(reportedPage({ event: "ready", port: 4100, url: "http://10.0.0.2:4100/" })).toBeUndefined();
    expect(reportedPage({ event: "ready", port: 4100, url: "not a url" })).toBeUndefined();
  });
});

describe("launchEnv", () => {
  it("drops Electron's variables and an inherited launcher variable, and adds the OS's tool folders after the person's", () => {
    const env = launchEnv({ PATH: ["/usr/bin", "/opt/homebrew/bin"].join(":"), ELECTRON_RUN_AS_NODE: "1", CHROME_DESKTOP: "x", [LAUNCHER_ENV]: "ipc", HOME: "/h" }, ["/opt/homebrew/bin", "/usr/local/bin"], ":");
    expect(env).toEqual({ PATH: "/usr/bin:/opt/homebrew/bin:/usr/local/bin", HOME: "/h" });
  });
});
