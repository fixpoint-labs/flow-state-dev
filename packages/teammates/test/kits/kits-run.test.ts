/**
 * An app folder's kits, running: a kit's worker joins the starter team, its block is a tool that
 * worker calls, and its `kit.ts` hook runs on every request, all from files in the app folder,
 * importing the SDK by name with no `node_modules` of their own.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { initAppFolder } from "../../server/init.ts";
import { openTeammatesApp } from "../../server/open.ts";
import { KitError } from "../../server/kits/manifest.ts";
import { GREETER, writeKit } from "./fixture.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function appFolder(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "teammates-kits-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "app");
  await initAppFolder(dir);
  return dir;
}

/** The greeter's answer calls `greet` once, then says it did. */
const models = scriptedModels({}, ({ said, step }) =>
  said.includes("PLEASE GREET ADA") && said.includes("greet people") ? (step === 0 ? { call: { name: "greet", args: { name: "Ada" } } } : { text: "greeted" }) : { text: "ok" },
);

async function open(appDir: string) {
  const app = await openTeammatesApp(appDir, { env: { PATH: process.env.PATH }, modelResolver: models as never, scriptedHarnessStepMs: 50 });
  cleanups.push(() => app.state.dispose().catch(() => {}));
  return app;
}

const waitFor = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
};

describe("an app folder's kits, running", () => {
  it("adds the kit's worker to the starter team, calls its block as a tool, and runs its hook", async () => {
    const appDir = await appFolder();
    const kit = writeKit(appDir, "greeter", GREETER);
    const app = await open(appDir);
    const { createInProcessFetch } = await import("@flow-state-dev/engine");
    const loopback = createInProcessFetch(app.state as never) as unknown as typeof fetch;
    const client = createClient({ userId: "you", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
    const session = await createWorkforceClient(client).ensureWorkerSession({ worker: "teammates.greeter" });
    await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "you", sessionId: session.id, input: { message: "PLEASE GREET ADA" } }),
    });
    await waitFor(() => existsSync(join(kit, "out", "finished")), "the kit's requestFinished hook");
    expect(readFileSync(join(kit, "out", "greeted"), "utf8")).toBe("hello Ada");
  });

  it("runs the team from kits alone when the starter team is off", async () => {
    const appDir = await appFolder();
    writeFileSync(join(appDir, "teammates.json"), JSON.stringify({ disabledKits: ["starter"] }));
    writeKit(appDir, "crew", {
      "workforce/teams/crew/TEAM.md": "---\nname: Crew\ndescription: A crew of one.\n---\n\nThe crew.\n",
      "workforce/teams/crew/workers/solo/WORKER.md": "---\nname: Solo\ndescription: Works alone.\n---\n\nYou work alone.\n",
    });
    const app = await open(appDir);
    const { createInProcessFetch } = await import("@flow-state-dev/engine");
    const loopback = createInProcessFetch(app.state as never) as unknown as typeof fetch;
    const client = createClient({ userId: "you", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
    const workers = createWorkforceClient(client);
    await expect(workers.ensureWorkerSession({ worker: "crew.solo" })).resolves.toMatchObject({ id: expect.any(String) });
    await expect(workers.ensureWorkerSession({ worker: "teammates.chief-of-staff" })).rejects.toThrow();
  });

  it("refuses two kits that bring the same file, naming both", async () => {
    const appDir = await appFolder();
    const worker = { "workforce/teams/teammates/workers/twin/WORKER.md": "---\nname: Twin\ndescription: One of two.\n---\n\nHi.\n" };
    writeKit(appDir, "left", worker);
    writeKit(appDir, "right", worker);
    await expect(open(appDir)).rejects.toThrow(/kits "left" and "right" both have workforce\/teams\/teammates\/workers\/twin\/WORKER\.md/);
  });

  it("refuses a kit whose code imports a package a kit can't reach, naming the file", async () => {
    const appDir = await appFolder();
    const kit = writeKit(appDir, "leaky", { "kit.ts": 'import "left-pad";\nexport default {};\n' });
    await expect(open(appDir)).rejects.toThrow(`${join(kit, "kit.ts")} imports "left-pad", which a kit can't`);
  });

  it("refuses a kit.ts whose default export isn't an FSD kit, naming the file", async () => {
    const appDir = await appFolder();
    const kit = writeKit(appDir, "plain", { "kit.ts": "export default { hooks: {} };\n" });
    await expect(open(appDir)).rejects.toThrow(`${join(kit, "kit.ts")} must default-export defineKit({ ... })`);
  });

  it("names the kit's own file when a block in it doesn't load", async () => {
    const appDir = await appFolder();
    const kit = writeKit(appDir, "broken", { "workforce/blocks/oops.ts": "export default 1;\nthrow new Error('oops at load');\n" });
    const error = await open(appDir).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/oops at load/);
    expect((error as Error).stack ?? "").toContain(join(kit, "workforce", "blocks", "oops.ts"));
  });

  it("refuses a kit made for another Teammates, and a folder that isn't a kit", async () => {
    const appDir = await appFolder();
    writeKit(appDir, "future", {}, { teammates: ">=99.0.0" });
    await expect(open(appDir)).rejects.toThrow(/kit "future" runs on Teammates >=99\.0\.0/);
    const other = await appFolder();
    writeFileSync(join(other, "kits", "README.md"), "kept");
    rmSync(join(other, "kits", "README.md"));
    writeKit(other, "loose");
    rmSync(join(other, "kits", "loose", "kit.json"));
    await expect(open(other)).rejects.toThrow(KitError);
  });
});
