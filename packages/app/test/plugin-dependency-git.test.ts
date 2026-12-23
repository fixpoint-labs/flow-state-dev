// FIX-3337: a Git dependency's address is written by its plugin's author, and it is cloned before the
// person allows anything. So git reaches only the host the check passed: it never follows a redirect,
// and it dials the addresses the check resolved, never resolving the name again.
//
// Real git, against https servers on loopback. Loopback is never a public host, so this file alone
// counts 127.0.0.1 as one and resolves "plugins.test" to it; a redirect's target (127.0.0.2) is
// never vetted, which is the point. git trusts the servers' certificate, and reaches them directly,
// through a wrapper on `run` that only this file installs.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addPlugin, packPlugin } from "../src/host/index";
import { useSandbox } from "./helpers";

const certs = mkdtempSync(join(tmpdir(), "fsd-git-tls-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=plugins.test", "-addext", "subjectAltName=DNS:plugins.test,IP:127.0.0.1,IP:127.0.0.2", "-keyout", join(certs, "key.pem"), "-out", join(certs, "cert.pem")], { stdio: "ignore" });
const tls = { key: readFileSync(join(certs, "key.pem")), cert: readFileSync(join(certs, "cert.pem")) };

/** Every git call, with its arguments and the env it was handed. */
const gitCalls: { args: readonly string[]; env: Readonly<Record<string, string>> }[] = [];

vi.mock("@flow-state-dev/workspace/internal", async (original) => {
  const actual = await original<typeof import("@flow-state-dev/workspace/internal")>();
  return {
    ...actual,
    isPublicIp: (address: string) => address === "127.0.0.1" || actual.isPublicIp(address),
    resolvePublicAddresses: async (hostname: string) => (hostname === "plugins.test" ? [{ address: "127.0.0.1", family: 4 }] : actual.resolvePublicAddresses(hostname)),
  };
});

vi.mock("@flow-state-dev/workspace", async (original) => {
  const actual = await original<typeof import("@flow-state-dev/workspace")>();
  return {
    ...actual,
    run: (file: string, args: string[], options: Parameters<typeof actual.run>[2]) => {
      if (file === "git") gitCalls.push({ args, env: options.env ?? {} });
      // Trust the test servers' certificate, and reach them without the machine's proxy.
      const env = { ...options.env, GIT_SSL_CAINFO: join(certs, "cert.pem"), HTTPS_PROXY: "", https_proxy: "", HTTP_PROXY: "", http_proxy: "", ALL_PROXY: "", all_proxy: "" };
      return actual.run(file, args, { ...options, env });
    },
  };
});

const box = useSandbox();
const HOST_RANGE = { "@flow-state-dev/core": ">=0.7.0 <0.8.0" };

/** An https server on `host`, answering every request with `answer` and keeping each one's address and Host header. */
async function serve(host: string, answer: (url: string) => { status: number; headers?: Record<string, string> }): Promise<{ server: Server; port: number; asked: { url: string; host: string }[] }> {
  const asked: { url: string; host: string }[] = [];
  const server = createServer(tls, (request, response) => {
    asked.push({ url: request.url ?? "", host: request.headers.host ?? "" });
    const { status, headers } = answer(request.url ?? "");
    response.writeHead(status, headers).end();
  });
  await new Promise<void>((ready) => server.listen(0, host, ready));
  return { server, port: (server.address() as AddressInfo).port, asked };
}

const servers: Server[] = [];
afterEach(async () => {
  gitCalls.length = 0;
  await Promise.all(servers.splice(0).map((server) => new Promise((closed) => server.close(closed))));
});
afterAll(() => execFileSync("rm", ["-rf", certs]));
beforeAll(() => vi.stubEnv("GIT_TERMINAL_PROMPT", "0"));

/** Pack a plugin needing `board` at `address`, then add it, allowing whatever it shows. */
async function addNeeding(address: string): Promise<{ asked: boolean }> {
  const dir = join(box.root, "src", "notes-extra");
  box.plant(dir, { "package.json": JSON.stringify({ name: "notes-extra", version: "1.0.0", peerDependencies: { ...HOST_RANGE, board: address }, flowState: {} }), "notes/notes-extra.md": "notes\n" });
  const { file } = await packPlugin(dir, join(box.root, "out"));
  const seen = { asked: false };
  await addPlugin(file, { workingRoot: box.root, principals: "single", scope: "user", allow: () => ((seen.asked = true), true) });
  return seen;
}

describe("cloning a Git dependency", () => {
  it("never follows a redirect: a public host sending git to a loopback server reaches nothing there, and the add fails naming the remote", async () => {
    const sink = await serve("127.0.0.2", () => ({ status: 404 }));
    servers.push(sink.server);
    const origin = await serve("127.0.0.1", (url) => ({ status: 302, headers: { location: `https://127.0.0.2:${sink.port}${url}` } }));
    servers.push(origin.server);
    const address = `git+https://127.0.0.1:${origin.port}/acme/board.git`;
    await expect(addNeeding(address)).rejects.toThrow(new RegExp(`could not fetch https://127\\.0\\.0\\.1:${origin.port}/acme/board\\.git`));
    expect(origin.asked.length).toBeGreaterThan(0);
    expect(sink.asked).toEqual([]);
  });

  it("dials the address the check resolved, not whatever the name resolves to when git connects", async () => {
    // "plugins.test" resolves nowhere for git itself: only the pinned address reaches this server.
    const origin = await serve("127.0.0.1", () => ({ status: 404 }));
    servers.push(origin.server);
    await expect(addNeeding(`git+https://plugins.test:${origin.port}/acme/board.git`)).rejects.toThrow(/could not fetch https:\/\/plugins\.test/);
    expect(origin.asked[0]).toEqual({ url: "/acme/board.git/info/refs?service=git-upload-pack", host: `plugins.test:${origin.port}` });
  });

  it("over ssh, connects to the address the check resolved, checking the host key under the host's own name", async () => {
    await expect(addNeeding("git+ssh://git@plugins.test:2222/acme/board.git")).rejects.toThrow(/could not fetch ssh:\/\/git@plugins\.test:2222/);
    const clone = gitCalls.find((call) => call.args.includes("clone"));
    expect(clone?.env.GIT_SSH_COMMAND).toBe("ssh -o 'HostName=127.0.0.1' -o 'HostKeyAlias=[plugins.test]:2222'");
  });
});
