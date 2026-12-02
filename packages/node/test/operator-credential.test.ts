/**
 * The operator credential, served for real on loopback: a caller without it
 * is refused, a caller with it is the operator, the tick's secret is the
 * scheduler's on the scheduled source only, and the page never carries it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { operatorCredentialOf } from "@flow-state-dev/engine/host";
import { defineFlow, handler } from "@flow-state-dev/core";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { z } from "zod";
import { serve, type ServeHandle } from "../src/serve";
import { operatorCredential } from "../src/operator-credential";

const whoFlow = defineFlow({
  kind: "who",
  actions: {
    whoami: handler({ name: "whoami", inputSchema: z.object({}).passthrough(), execute: () => undefined }),
  },
})();

const handles: ServeHandle[] = [];
afterEach(async () => {
  await Promise.all(handles.splice(0).map((h) => h.close()));
  vi.unstubAllEnvs();
});

async function pages(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fsd-operator-"));
  await writeFile(join(dir, "index.html"), "<!doctype html><html><head></head><body></body></html>");
  return dir;
}

async function served(flows = [whoFlow]) {
  const operator = operatorCredential({ userId: "you", orgId: "org_lab" });
  const app = createFlowState({ flows, stores: { default: { primary: inMemoryStores() } }, ...operator });
  const handle = await serve(app, { port: 0, host: "127.0.0.1", staticDir: await pages(), devtoolConfig: app.meta.devtool, handleSignals: false });
  handles.push(handle);
  return { operator, app, origin: `http://127.0.0.1:${handle.port}` };
}

const act = (origin: string, headers: Record<string, string> = {}) =>
  fetch(`${origin}/api/flows/who/actions/whoami`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ userId: "you", sessionId: oneOffSessionId(), input: {} }),
  });

describe("operatorCredential()", () => {
  it("refuses a caller with no bearer or a wrong one, and takes the minted one as the operator", async () => {
    const { operator, origin } = await served();
    expect((await act(origin)).status).toBe(401);
    const wrong = await act(origin, { authorization: "Bearer not-it" });
    expect(wrong.status).toBe(401);
    // A wrong bearer is told where the right one is, not that a scheduler's secret was wrong.
    expect(JSON.stringify(await wrong.json())).toContain("open the link `fsdev dev` printed");
    const ok = await act(origin, { authorization: `Bearer ${operator.devtool.bearerToken.secret}` });
    expect(ok.status).toBe(202);
  });

  it("mints a new credential on each start", () => {
    const a = operatorCredential({ userId: "you", orgId: "org_lab" });
    const b = operatorCredential({ userId: "you", orgId: "org_lab" });
    expect(a.devtool.bearerToken.secret).not.toBe(b.devtool.bearerToken.secret);
    expect(a.devtool.bearerToken.resolvePrincipal).toBe(a.resolvePrincipal);
  });

  it("never writes the credential into a served page", async () => {
    const { operator, origin } = await served();
    const html = await (await fetch(`${origin}/`)).text();
    expect(html).toContain('"userId":"you"');
    expect(html).not.toContain(operator.devtool.bearerToken.secret);
    expect(html).not.toContain("bearerToken");
  });

  it("takes CRON_SECRET only on the scheduled source, and then as the scheduler", async () => {
    vi.stubEnv("CRON_SECRET", "tick-secret");
    const operator = operatorCredential({ userId: "you", orgId: "org_lab" });
    const cron = "tick-secret";
    const context = (source: string) => ({
      source,
      request: new Request("http://127.0.0.1/", { headers: { authorization: `Bearer ${cron}` } }),
      envelope: { flowKind: "who", action: "whoami", sessionId: undefined, metadata: {}, input: {} },
      rawBody: new Uint8Array(0),
    });
    await expect(operator.resolvePrincipal(context("http") as never)).rejects.toMatchObject({ status: 401 });
    expect(await operator.resolvePrincipal(context("scheduled") as never)).toEqual({ userId: "scheduler", orgId: "org_lab" });
  });

  it("makes a CRON_SECRET for the process when none is set, so the server's own tick can pass", () => {
    vi.stubEnv("CRON_SECRET", "");
    operatorCredential({ userId: "you", orgId: "org_lab" });
    expect(process.env.CRON_SECRET?.length).toBeGreaterThan(0);
  });

  it("refuses to start, and then refuses requests, while a flow resolves its caller elsewhere", async () => {
    const own = defineFlow({
      kind: "own",
      authentication: { resolvePrincipal: () => ({ userId: "anyone", orgId: "org_lab" }) },
      actions: { ping: handler({ name: "ping", inputSchema: z.object({}).passthrough(), execute: () => undefined }) },
    })();
    const operator = operatorCredential({ userId: "you", orgId: "org_lab" });
    const app = createFlowState({ flows: [whoFlow, own], stores: { default: { primary: inMemoryStores() } }, ...operator });
    await expect(serve(app, { port: 0, host: "127.0.0.1", devtoolConfig: app.meta.devtool, handleSignals: false })).rejects.toThrow(/flow "own"/);
    await app.dispose();

    // Registered after start: the next request is refused rather than served.
    const { app: live, origin } = await served();
    live.register(own);
    const refused = await act(origin, { authorization: `Bearer ${operatorCredentialOf(live.meta.devtool)!.secret}` });
    expect(refused.status).toBe(500);
  });
});
