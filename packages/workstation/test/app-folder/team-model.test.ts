/**
 * What a plugin's own model call, and the team's helper calls, run on in an ordinary install: the
 * folder's settings decide, with no `FSDEV_*` variable set. Every other test hands the app a
 * scripted resolver, which answers any model string, so none of them can see this.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { grantTrust, openAppFolder } from "@flow-state-dev/app/host";
import { APP_START_SECRET_HEADER } from "@flow-state-dev/app/react";
import { createClient } from "@flow-state-dev/client";
import { defineFlow, defineKit, generator } from "@flow-state-dev/core";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { workstation } from "../../kit.mts";
import { workstationApp } from "../../server/app.ts";

const INTENTS = ["chat", "utility", "plan", "synthesize", "code", "reason"] as const;

/** A plugin's kit whose flow makes one model call per action, on the model string the action is named for. */
const plugin = defineKit({
  name: "own-calls",
  install: () => {
    const call = (name: string, model: string) => ({ block: generator({ name, model, itemVisibility: { client: false, history: false }, inputSchema: z.object({}), prompt: "Answer.", user: () => "Hello." }) });
    return { flows: [defineFlow({ kind: "own-calls", actions: Object.fromEntries(INTENTS.map((intent) => [intent, call(intent, `intent/${intent}`)])) } as never)() as never] };
  },
});

const cleanups: (() => Promise<void> | void)[] = [];
/** The model named in each request that left for a provider: OpenAI's names it in the body, Google's in the address. */
let asked: string[] = [];

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  asked = [];
  vi.stubGlobal("fetch", async (url: unknown, init?: { body?: string }) => {
    const model = /\/models\/([^:/]+):/.exec(String(url))?.[1] ?? (JSON.parse(init?.body ?? "{}") as { model?: string }).model;
    if (model !== undefined) asked.push(model); // GitHub is asked about the machine's token here too
    return Response.json({ error: { message: "stop here", type: "invalid_request_error" } }, { status: 400 });
  });
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Workstation on a new folder with `settings`, and what one of the plugin's calls failed with. */
const openTeam = async (settings: Record<string, unknown>) => (await openLiveTeam(settings)).call;

/** {@link openTeam}, with a save as Settings makes it while the server runs, which only a `trusted` folder takes. */
async function openLiveTeam(settings: Record<string, unknown>, trusted = false) {
  const root = mkdtempSync(join(tmpdir(), "workstation-team-model-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".flow-state"));
  writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ workstation: { coding: false, ...settings } }));
  if (trusted) {
    vi.stubEnv("HOME", join(root, "home")); // the trust is recorded there
    await grantTrust(root, [workstation]);
  }
  const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {}, startSecret: "s3cret" });
  const state = await workstationApp(opened, { moreKits: [plugin()] });
  cleanups.push(() => state.dispose().catch(() => {}));
  const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
  const fetcher = ((input, init) => inProcess(input, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [APP_START_SECRET_HEADER]: "s3cret" } })) as typeof fetch;
  const client = createClient({ userId: "you", baseUrl: "", fetcher });
  return {
    call: async (action: (typeof INTENTS)[number]) => (await client.flow("own-calls").send(action, {}, { sessionId: "s1" })).result(),
    save: async (changed: Record<string, unknown>) => (await client.flow("app-admin-guarded").send("saveSettings", { scope: "folder", value: { coding: false, ...settings, ...changed } }, { sessionId: "s2" })).result(),
  };
}

describe("a plugin's own model call", () => {
  it("runs on the team's model from Settings when it asks for intent/chat", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const call = await openTeam({ model: "openai/gpt-6-sol" });
    await call("chat");
    expect(asked).toEqual(["gpt-6-sol"]);
  }, 60_000);

  it("runs on the helper model when it asks for intent/utility, as a consult of another teammate's conversation does", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const call = await openTeam({ model: "openai/gpt-6-sol" });
    await call("utility");
    expect(asked).toEqual(["gpt-6-luna"]);
  }, 60_000);

  it("runs on a Google model on a Google key alone, which Settings takes", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
    const call = await openTeam({ model: "google/gemini-3.8-flash" });
    await call("chat");
    await call("utility"); // the small model the same key reaches
    expect(asked).toEqual(["gemini-3.8-flash", "gemini-3.1-flash-lite"]);
  }, 60_000);

  it("runs each type of work on the model Settings chooses for it, and the rest on the team's", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const models = { model: "openai/team", utilityModel: "openai/small", planModel: "openai/planner", synthesizeModel: "openai/combiner", codeModel: "openai/coder" };
    const call = await openTeam({ ...models, modelsAdded: Object.values(models) });
    for (const intent of INTENTS) await call(intent);
    expect(asked).toEqual(["team", "small", "planner", "combiner", "coder", "team"]);
  }, 60_000);

  it("runs on the team's model when no key reaches the one chosen for the type of work", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const call = await openTeam({ model: "openai/team", modelsAdded: ["openai/team"], reasonModel: "anthropic/claude-opus-5-5" });
    await call("reason");
    expect(asked).toEqual(["team"]);
  }, 60_000);

  // Off means it can't run: hiding it from the pickers would leave a plugin spending on it.
  it("is refused by name, with no call made, for a model that is off or that nobody listed", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const call = await openTeam({ model: "openai/gpt-6-sol", modelsOff: ["openai/gpt-6.2-astra"], planModel: "openai/gpt-6.2-astra", codeModel: "openai/unheard-of", reasonModel: "openai:gpt-6.2-astra" });
    for (const [intent, model] of [["plan", "gpt-6.2-astra"], ["code", "unheard-of"], ["reason", "gpt-6.2-astra"]] as const) {
      const result = await call(intent);
      expect(result.status).toBe("failed");
      expect(JSON.stringify(result)).toMatch(new RegExp(`${model}.*not allowed in this app`));
    }
    expect(asked).toEqual([]);
  }, 60_000);

  // An install's own list is the whole list: a shipped model it leaves out doesn't run. An entry nothing can call is offered as unavailable, and must not stop the app.
  it("runs only what the folder's own models list names, when it writes one", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const call = await openTeam({ model: "openai/gpt-6-sol", models: ["openai/planner", "no-maker"], planModel: "openai/planner", codeModel: "openai/gpt-6.2-sol" });
    await call("plan");
    expect(JSON.stringify(await call("code"))).toMatch(/gpt-6.2-sol.*not allowed in this app/);
    await call("utility"); // the shipped helper model is off the list, so the team's own answers
    expect(asked).toEqual(["planner", "gpt-6-sol"]);
  }, 60_000);

  // Turning a model off is how someone stops paying for it, so it can't wait for a restart.
  it("stops calling a model the moment Settings turns it off, and calls one the moment it is added", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const { call, save } = await openLiveTeam({ model: "openai/gpt-6-sol", planModel: "openai/planner", modelsAdded: ["openai/planner"], codeModel: "openai/coder" }, true);
    await call("plan");
    await call("utility");
    expect(JSON.stringify(await call("code"))).toMatch(/coder.*not allowed in this app/);
    expect(asked.splice(0)).toEqual(["planner", "gpt-6-luna"]);

    expect((await save({ modelsAdded: ["openai/coder"], modelsOff: ["openai/gpt-6-luna"] })).status).toBe("completed");
    expect(JSON.stringify(await call("plan"))).toMatch(/planner.*not allowed in this app/);
    await call("code");
    await call("utility"); // its model is off now, so the team's own answers
    expect(asked).toEqual(["coder", "gpt-6-sol"]);
  }, 60_000);

  it("fails naming the provider and its key when no key reaches the team's model", async () => {
    const call = await openTeam({ model: "openai/gpt-6-sol" });
    const result = await call("chat");
    expect(asked).toEqual([]);
    expect(result.status).toBe("failed");
    expect(JSON.stringify(result)).toContain("OPENAI_API_KEY");
  }, 60_000);
});
