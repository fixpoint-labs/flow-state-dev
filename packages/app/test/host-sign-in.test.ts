// FIX-3198: the app host signs callers in on its own port, a restart child takes the one cookie
// key and the password's hash from its parent over IPC, and `hash-password` is every kit app's.
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowApiRouter } from "@flow-state-dev/engine/host";
import { hashPassword, isPasswordHash } from "@flow-state-dev/node/sign-in";
import { runAppHost, type AppHost } from "../src/host/server/serve-host";
import { hashPasswordCommand } from "../src/host/cli/sign-in";

const PASSWORD = "correct horse battery";
const HASH = hashPassword(PASSWORD);

const router: FlowApiRouter = {
  GET: async (_req, ctx) => Response.json({ path: ctx.params.path }),
  POST: async () => new Response(null, { status: 202 }),
  PATCH: async () => new Response(null, { status: 200 }),
  DELETE: async () => new Response(null, { status: 204 }),
};

let host: AppHost | undefined;
afterEach(async () => {
  await host?.close();
  host = undefined;
  vi.restoreAllMocks();
});

describe("runAppHost({ signIn })", () => {
  it("answers the API only to a signed-in caller, and the health check to anyone", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    host = await runAppHost({
      port: 0,
      cwd: process.cwd(),
      open: false,
      signIn: { cookie: "note-app_session_x", name: "note-app", passwordHash: () => HASH },
      runtime: async () => ({ serveApp: router, flowNames: ["notes"], dataLine: "-", releaseRuntime: async () => {} }),
    });
    const origin = host.url.replace(/\/$/, "");
    expect((await fetch(`${origin}/api/flows/notes/x`)).status).toBe(401);
    expect((await fetch(`${origin}/healthz`)).status).toBe(200);
    const signedIn = await fetch(`${origin}/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: PASSWORD }).toString(),
      redirect: "manual",
    });
    const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
    expect(cookie.startsWith("note-app_session_x=")).toBe(true);
    const api = await fetch(`${origin}/api/flows/notes/x`, { headers: { cookie } });
    expect(api.status).toBe(200);
  });
});

/** restart-parent.ts with no ask made yet: it asks its parent once per process. */
async function freshRestartParent() {
  vi.resetModules();
  return import("../src/host/server/restart-parent");
}

describe("a restart child's sign-in", () => {
  afterEach(() => {
    delete process.send;
  });

  it("is asked of the parent over IPC and is what the parent answers", async () => {
    const sent: unknown[] = [];
    const listeners: ((message: unknown) => void)[] = [];
    // The test runner talks to its worker over the process's own channel: hold this one's listeners apart.
    vi.spyOn(process, "on").mockImplementation(((event: string, listener: (message: unknown) => void) => {
      if (event === "message") listeners.push(listener);
      return process;
    }) as never);
    vi.spyOn(process, "off").mockImplementation((() => process) as never);
    process.send = ((message: unknown) => (sent.push(message), true)) as typeof process.send;
    const { takeHandedSignIn } = await freshRestartParent();
    const handed = takeHandedSignIn();
    // Asked once: the host reads the same answer `start` did.
    expect(takeHandedSignIn()).toBe(handed);
    expect(sent).toEqual([{ fsdevSignInWanted: true }]);
    // The parent's answer, as superviseHost sends it.
    for (const listener of listeners) listener({ fsdevSignIn: { key: "the-parents-key", hash: HASH } });
    await expect(handed).resolves.toEqual({ key: "the-parents-key", hash: HASH });
  });

  it("refuses with no parent to ask", async () => {
    const { takeHandedSignIn } = await freshRestartParent();
    await expect(takeHandedSignIn()).rejects.toThrow(/restart parent/);
  });
});

describe("hash-password", () => {
  const run = async (text: string) => {
    const written: string[] = [];
    const errors: string[] = [];
    const code = await hashPasswordCommand({ input: Readable.from([text]), write: (line) => written.push(line), error: (t) => errors.push(t) });
    return { code, written, errors };
  };

  it("writes a hash of the password's first line, and nothing else, to stdout", async () => {
    const { code, written, errors } = await run(`${PASSWORD}\nignored`);
    expect(code).toBe(0);
    expect(written).toHaveLength(1);
    expect(isPasswordHash(written[0]!)).toBe(true);
    expect(errors).toEqual([]);
  });

  it("refuses a password under 10 characters (exit 2), on stderr", async () => {
    const { code, written, errors } = await run("too short\n");
    expect(code).toBe(2);
    expect(written).toEqual([]);
    expect(errors.join("")).toContain("at least 10 characters");
  });
});
