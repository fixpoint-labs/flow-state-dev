/** The list of models a teammate may be given, changed in Settings while the team works: it applies with no restart. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { APP_START_SECRET_HEADER } from "@flow-state-dev/app/react";
import { grantTrust, openAppFolder } from "@flow-state-dev/app/host";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient, rosterView } from "@flow-state-dev/workforce/browser";
import { appContextView } from "../../flows/lab-context-ref.mts";
import { workstation } from "../../kit.mts";
import { adminSettingsView } from "../../server/admin-ref.ts";
import { workstationApp } from "../../server/app.ts";
import { canReply, startingModels } from "../../server/model-list.ts";

const cleanups: (() => Promise<void> | void)[] = [];
beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "test-key");
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

it("gives a teammate a model saved a moment ago, and refuses one taken off the list", async () => {
  const top = mkdtempSync(join(tmpdir(), "workstation-models-live-"));
  cleanups.push(() => rmSync(top, { recursive: true, force: true }));
  vi.stubEnv("HOME", join(top, "home")); // the trust granted below is recorded there
  const root = join(top, "folder");
  const file = join(root, ".flow-state", "settings.json");
  mkdirSync(join(root, ".flow-state"), { recursive: true });
  writeFileSync(file, JSON.stringify({ workstation: { coding: false, model: "openai/team" } }));
  await grantTrust(root, [workstation]);
  const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {}, startSecret: "s3cret" });
  const state = await workstationApp(opened);
  cleanups.push(() => state.dispose().catch(() => {}));
  const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
  const fetcher = ((input, init) => inProcess(input, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [APP_START_SECRET_HEADER]: "s3cret" } })) as typeof fetch;
  const client = createClient({ userId: "you", baseUrl: "", fetcher });
  const run = async (flow: string, action: string, input: Record<string, unknown>) => (await client.flow(flow).send(action, input, { sessionId: `s-${flow}-${action}` })).result();
  const save = (modelsAdded: string[], modelsOff: string[] = [], flow = "app-admin-guarded") => run(flow, "saveSettings", { scope: "folder", value: { ...JSON.parse(readFileSync(file, "utf8")).workstation, modelsAdded, modelsOff } });
  const give = (model: string) => run("workforce-roster", "edit", { id: "teammates.writer", settingsPatch: { model } });
  const offered = async () => (await client.view(appContextView, {})).value!.models.map(({ id }) => id);

  expect((await give("openai/new")).error?.message).toContain("isn't a model this app runs workers on");
  expect((await save(["openai/new"])).status).toBe("completed");
  const shipped = startingModels(undefined).filter(canReply);
  expect(await offered()).toEqual(["openai/team", ...shipped, "openai/new"]);
  expect((await give("openai/new")).status).toBe("completed");
  expect((await client.view(rosterView, {})).value!.find(({ id }) => id === "teammates.writer")!.settings.model).toBe("openai/new");
  expect(((await client.view(adminSettingsView, {} as never)).value as { changed: boolean }).changed).toBe(false);

  await save([], [shipped[0]!]);
  expect(await offered()).toEqual(["openai/team", ...shipped.slice(1)]);
  expect((await give("openai/new")).status).toBe("failed");

  // A list of the install's own, in place of the shipped one, applies at once too.
  const saved = JSON.parse(readFileSync(file, "utf8")).workstation;
  expect((await run("app-admin-guarded", "saveSettings", { scope: "folder", value: { ...saved, models: ["openai/own"], modelsOff: [] } })).status).toBe("completed");
  expect(await offered()).toEqual(["openai/team", "openai/own"]);
  expect((await client.view(adminSettingsView, {} as never)).value as { changed: boolean }).toMatchObject({ changed: false });
  await run("app-admin-guarded", "saveSettings", { scope: "folder", value: { ...saved } });

  // Saved through the settings flow, it waits for a restart, start secret or not.
  expect((await save(["openai/new"], [], "app-admin")).status).toBe("completed");
  expect(await offered()).toEqual(["openai/team", ...shipped.slice(1)]);
}, 60_000);

// A model turned off after a teammate was given it must not stop that teammate: it answers on the team's model, and its own setting stays for when the model is back.
it("answers on the team's model for a teammate whose model was turned off, keeping the teammate's setting", async () => {
  const top = mkdtempSync(join(tmpdir(), "workstation-models-off-"));
  cleanups.push(() => rmSync(top, { recursive: true, force: true }));
  vi.stubEnv("HOME", join(top, "home"));
  const root = join(top, "folder");
  const file = join(root, ".flow-state", "settings.json");
  mkdirSync(join(root, ".flow-state"), { recursive: true });
  writeFileSync(file, JSON.stringify({ workstation: { coding: false, model: "openai/team", modelsAdded: ["openai/new"] } }));
  await grantTrust(root, [workstation]);
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: string }) => {
    const model = (JSON.parse(init?.body ?? "{}") as { model?: string }).model;
    if (model !== undefined) asked.push(model);
    return Response.json({ error: { message: "stop here", type: "invalid_request_error" } }, { status: 400 });
  });
  cleanups.push(() => void vi.unstubAllGlobals());
  const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: root, principals: "single", write: () => {}, startSecret: "s3cret" });
  const state = await workstationApp(opened);
  cleanups.push(() => state.dispose().catch(() => {}));
  const inProcess = createInProcessFetch(state as never) as unknown as typeof fetch;
  const fetcher = ((input, init) => inProcess(input, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [APP_START_SECRET_HEADER]: "s3cret" } })) as typeof fetch;
  const client = createClient({ userId: "you", baseUrl: "", fetcher });
  const run = async (flow: string, action: string, input: Record<string, unknown>) => (await client.flow(flow).send(action, input, { sessionId: `s-${flow}-${action}` })).result();
  expect((await run("workforce-roster", "edit", { id: "teammates.writer", settingsPatch: { model: "openai/new" } })).status).toBe("completed");
  const saved = JSON.parse(readFileSync(file, "utf8")).workstation;
  expect((await run("app-admin-guarded", "saveSettings", { scope: "folder", value: { ...saved, modelsOff: ["openai/new"] } })).status).toBe("completed");

  const session = await createWorkforceClient(client).ensureWorkerSession({ worker: "teammates.writer" });
  await (await client.flow(session.flowId ?? session.flowKind).send("respond", { message: "Hello." }, { sessionId: session.id })).result();
  // The off model is passed over with no call; the team's model is the one asked.
  expect(asked).toEqual(["team"]);
  expect((await client.view(rosterView, {})).value!.find(({ id }) => id === "teammates.writer")!.settings.model).toBe("openai/new");
}, 60_000);
