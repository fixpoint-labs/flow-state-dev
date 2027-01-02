/**
 * Plugin Manager writes plugins as drafts, and only there. What each case guards:
 *
 * - **Confined drafts.** The drafts place opens on the fixed `.flow-state/data/.plugin-drafts/`,
 *   never on a name the model chose: a draft name or path with `..`, an absolute one, a hidden
 *   file, the host-built bundle, or a settings, keys or trust name is refused with nothing written
 *   anywhere. Opened on the model's name (the `unconfined-name` control), `..` walks out of it.
 * - **Any installed plugin can change in place.** A draft started from an installed plugin under its
 *   own name, an imported one included, copies its files to change it in place; under a new name it
 *   is a separate copy. The installed plugin itself is untouched until Apply.
 * - **No shared memory.** The builder runs on its own `plugins` worker flow, so its turn
 *   writes no memory episode; on the `agent` flow (the `shared-memory` control) every answer is
 *   captured into the user's episodes.
 * - **Trusted folders only, the setting, the card.** On an untrusted folder every tool refuses and
 *   says why; the setting off leaves it off the roster; its turn emits the card's `{ draft, scope }`
 *   and nothing else.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPlugin, disablePlugin, enablePlugin, pluginDraftsDir, readEnables } from "@flow-state-dev/app/host";
import { createClient } from "@flow-state-dev/client";
import { defineKit, slot, type KitInstance } from "@flow-state-dev/core";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { z } from "zod";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openWorkstation } from "../host.mts";
import { workstation } from "../kit.mts";
import { resolveSettings } from "../server/kit.ts";
import { PLUGIN_BUILDER_WORKER, type PluginsFolder } from "../server/plugin-manager.ts";
import { PLUGIN_MANAGER_WORKER } from "../src/lib/plugin-draft.ts";
import { deleteDraftFile, installedPlugins, readDraftFile, readInstalledFile, startDraft, writeDraftFile, type PluginScope } from "../server/plugin-drafts.ts";
import { PLUGIN_CHANGE_DATA_TYPE, PLUGIN_DRAFT_DATA_TYPE } from "../src/lib/plugin-draft.ts";
import { BOT_FACES, TEAMMATE_COLORS } from "../src/lib/looks.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

/** A scratch home and a folder in a git repository, and every file under the scratch root. */
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "workstation-plugin-builder-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  vi.stubEnv("HOME", join(root, "home"));
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const scopes: PluginScope[] = [
    { scope: "user", path: join(root, "home", ".flow-state") },
    { scope: "folder", path: join(repo, ".flow-state") },
  ];
  const files = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === ".git") continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else out.push(relative(root, full));
      }
    };
    walk(root);
    return out.sort();
  };
  return { root, repo, scopes, files, drafts: pluginDraftsDir(repo) };
}

/** An installed plugin `name` in the folder scope, enabled from `source`. */
async function installed(s: ReturnType<typeof scratch>, name: string, source: string) {
  const dir = join(s.repo, ".flow-state", "plugins", name);
  mkdirSync(join(dir, "kit"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }));
  writeFileSync(join(dir, "kit", "index.ts"), "export default 1;\n");
  writeFileSync(join(dir, "kit", "bundle.mjs"), "export default 1;\n");
  writeFileSync(join(dir, ".env"), "SECRET=1\n");
  await enablePlugin({ workingRoot: s.repo, trust: { trusted: true } }, "folder", name, "sha256-test", source);
}

describe("the drafts place", () => {
  it("writes, reads and deletes a file of a draft, under the drafts folder only", async () => {
    const s = scratch();
    expect(await writeDraftFile(s.repo, "time-teller", "kit/index.ts", "export default 1;\n")).toMatchObject({ path: "time-teller/kit/index.ts", created: true });
    expect(readFileSync(join(s.drafts, "time-teller", "kit", "index.ts"), "utf8")).toBe("export default 1;\n");
    expect((await readDraftFile(s.repo, "time-teller", "kit/index.ts")).content).toBe("export default 1;\n");
    await deleteDraftFile(s.repo, "time-teller", "kit/index.ts");
    expect(existsSync(join(s.drafts, "time-teller", "kit", "index.ts"))).toBe(false);
  });

  // The model chooses both strings: each must be refused before anything is written, anywhere.
  it.each([
    ["a draft name with ..", "../escape", "kit/index.ts"],
    ["a nested draft name", "a/b", "kit/index.ts"],
    ["an absolute draft name", "/tmp/escape", "kit/index.ts"],
    ["a path with ..", "time-teller", "../../settings.json"],
    ["a path that climbs out of the drafts", "time-teller", "../../../escape.ts"],
    ["an absolute path", "time-teller", "/etc/escape"],
    ["a Windows path", "time-teller", "kit\\..\\..\\escape.ts"],
    ["a hidden file", "time-teller", ".env"],
    ["a hidden folder", "time-teller", "kit/.cache/x.ts"],
    ["the host-built bundle", "time-teller", "kit/bundle.mjs"],
    ["the settings file", "time-teller", "settings.json"],
    ["the trust record", "time-teller", "Trust.json"],
    ["node_modules", "time-teller", "node_modules/x/index.js"],
  ])("refuses %s, and writes nothing", async (_what, draft, path) => {
    const s = scratch();
    const before = s.files();
    await expect(writeDraftFile(s.repo, draft, path, "x")).rejects.toThrow();
    expect(s.files()).toEqual(before);
  });

  it("refuses a package.json that names another plugin, so a draft never installs over one", async () => {
    const s = scratch();
    await expect(writeDraftFile(s.repo, "time-teller", "package.json", JSON.stringify({ name: "decision-log", version: "1.0.0" }))).rejects.toThrow(/"name" is the draft's, "time-teller"/);
    expect(existsSync(join(s.drafts, "time-teller"))).toBe(false);
  });

  // FIX-3337 D1: a draft is started with the manifest the start reads, so it passes once staged.
  it("starts an empty draft with a package.json the host reads as a plugin of that name", async () => {
    const s = scratch();
    expect((await startDraft(s.repo, s.scopes, "clock")).files).toEqual(["package.json"]);
    expect(await checkPlugin({ name: "clock", path: join(s.drafts, "clock"), scope: "folder" })).toEqual({ fills: true, required: [], needs: [] });
  });
});

describe("an installed plugin", () => {
  it("imported from elsewhere changes in place under its own name, and its installed files stay untouched until Apply", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    const same = await startDraft(s.repo, s.scopes, "weather", { plugin: "weather", scope: "folder" });
    expect(same.files).toEqual(["kit/index.ts", "package.json"]);
    expect(JSON.parse(readFileSync(join(s.drafts, "weather", "package.json"), "utf8")).name).toBe("weather");
    await expect(writeDraftFile(s.repo, "weather", "kit/index.ts", "export default 2;\n")).resolves.toMatchObject({ created: false });
    expect(readFileSync(join(s.repo, ".flow-state", "plugins", "weather", "kit", "index.ts"), "utf8")).toBe("export default 1;\n");
  });

  it("copied under a new name is renamed and leaves out the bundle and hidden files", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    const copy = await startDraft(s.repo, s.scopes, "my-weather", { plugin: "weather", scope: "folder" });
    expect(copy.files).toEqual(["kit/index.ts", "package.json"]);
    expect(JSON.parse(readFileSync(join(s.drafts, "my-weather", "package.json"), "utf8")).name).toBe("my-weather");
    expect(readFileSync(join(s.repo, ".flow-state", "plugins", "weather", "package.json"), "utf8")).toContain('"weather"');
  });

  it("with a package.json that doesn't read is refused before any file is copied, so no half-made draft is left", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    writeFileSync(join(s.repo, ".flow-state", "plugins", "weather", "package.json"), "{ not json");
    await expect(startDraft(s.repo, s.scopes, "my-weather", { plugin: "weather", scope: "folder" })).rejects.toThrow(/package\.json that doesn't read/);
    expect(existsSync(join(s.drafts, "my-weather"))).toBe(false);
  });

  it("with a PNG icon keeps it byte for byte, so its other files can still be changed", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00]);
    mkdirSync(join(s.repo, ".flow-state", "plugins", "weather", "art"));
    writeFileSync(join(s.repo, ".flow-state", "plugins", "weather", "art", "icon.png"), png);
    const draft = await startDraft(s.repo, s.scopes, "weather", { plugin: "weather", scope: "folder" });
    expect(draft.files).toEqual(["art/icon.png", "kit/index.ts", "package.json"]);
    expect(readFileSync(join(s.drafts, "weather", "art", "icon.png")).equals(png)).toBe(true);
    // The model gets words, never an image's bytes read as words.
    await expect(readDraftFile(s.repo, "weather", "art/icon.png")).rejects.toThrow(/isn't text/);
  });

  it("shipped with its kit built and no source is refused, since the draft would lose its code", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    rmSync(join(s.repo, ".flow-state", "plugins", "weather", "kit", "index.ts"));
    await expect(startDraft(s.repo, s.scopes, "weather", { plugin: "weather", scope: "folder" })).rejects.toThrow(/no kit\/index\.ts/);
    expect(existsSync(join(s.drafts, "weather"))).toBe(false);
  });

  it("Plugin Manager wrote changes in place, under its own name", async () => {
    const s = scratch();
    await installed(s, "time-teller", "plugin-builder:time-teller");
    expect((await installedPlugins(s.scopes)).find((plugin) => plugin.name === "time-teller")?.source).toBe("plugin-builder:time-teller");
    await expect(writeDraftFile(s.repo, "time-teller", "kit/index.ts", "export default 2;\n")).resolves.toMatchObject({ created: true });
  });

  it("reads as an example, never its secrets", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    expect((await readInstalledFile(s.scopes, "folder", "weather", "kit/index.ts")).content).toBe("export default 1;\n");
    await expect(readInstalledFile(s.scopes, "folder", "weather", ".env")).rejects.toThrow(/hidden/);
    await expect(readInstalledFile(s.scopes, "folder", "../weather", "package.json")).rejects.toThrow();
  });
});

type Item = { type?: string; dataType?: string; value?: unknown };

/**
 * The lab's host in process, its model scripted: each worker's answer step calls `calls[worker]`
 * (in order, one per step) and then answers. Every block a model call is made for is recorded,
 * by the worker whose turn it was, so a memory capture is seen as the call it makes.
 */
type Call = { toolName: string; args: Record<string, unknown> };
type Message = { role?: string; content?: unknown };

async function openHost(options: {
  folder?: PluginsFolder;
  on?: boolean;
  calls?: Record<string, Call[]>;
  /** In place of `calls`: each step's call for a worker, from its turn's messages; none answers. */
  script?: (worker: string, messages: Message[]) => Call | undefined | Promise<Call | undefined>;
  /** Plugins' kits, installed beside Workstation's own. */
  kits?: readonly KitInstance[];
}) {
  const data = mkdtempSync(join(tmpdir(), "workstation-plugin-builder-host-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  let turn = "?";
  let ids = 0;
  const offered: Record<string, string[]> = {};
  const blocks: Record<string, string[]> = {};
  const results: string[] = [];
  const answer = async (block: string | undefined, o: { tools?: Array<{ name: string }>; messages?: Message[] }) => {
    // Plugin Builder's turns run in a task's session, beside whoever was spoken to: told apart by its tools.
    const tools = (o.tools ?? []).map((t) => t.name);
    const who = tools.includes("writePluginDraftFile") ? PLUGIN_BUILDER_WORKER : turn;
    (blocks[who] ??= []).push(block ?? "?");
    // A worker with skills answers on the answer's twin that carries the skill-loading tool.
    // Memory's observer, asked by a capture: one fact worth keeping, so a capture writes an episode.
    if (block === "memory/observe") return { text: JSON.stringify({ items: [{ subject: "user", content: "The user's favourite colour is teal.", importance: 0.9, durability: "permanent", category: "preference" }] }), finishReason: "stop" as const };
    if (block === undefined || !block.startsWith("agent-answer")) return { text: "{}", finishReason: "stop" as const };
    offered[who] = [...tools].sort();
    const done = (o.messages ?? []).filter((m) => m.role === "tool").length;
    results.push(...(o.messages ?? []).filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content)));
    const call = options.script !== undefined ? await options.script(who, o.messages ?? []) : options.calls?.[who]?.[done];
    if (call === undefined) return { text: "ok", finishReason: "stop" as const };
    return { toolCalls: [{ toolCallId: `call_${++ids}`, ...call }], finishReason: "tool-calls" as const };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: never) => answer(block, o),
    async *streamStep(o: never) {
      const result = await answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of ("toolCalls" in result ? result.toolCalls : undefined) ?? []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    },
  });
  const flowState = await openWorkstation({
    store: join(data, "workstation.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    ...(options.kits === undefined ? {} : { kits: options.kits }),
    pluginManager: { ...(options.on === undefined ? {} : { on: options.on }), ...(options.folder === undefined ? {} : { folder: options.folder }) },
    modelResolver: Object.assign(generate, { resolveId: (id: string) => id }) as never,
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  // Every resource key a turn writes, by the worker whose turn it was: a memory capture is seen as its write.
  const writes: Record<string, string[]> = {};
  {
    const store = (await (flowState as unknown as { getRuntime(): Promise<{ stores: { resourceState: { set: (...args: unknown[]) => Promise<unknown> } } }> }).getRuntime()).stores.resourceState;
    const set = store.set.bind(store);
    store.set = (scopeType: unknown, scopeId: unknown, key: unknown, ...rest: unknown[]) => {
      (writes[turn] ??= []).push(`${String(scopeType)}:${String(key)}`);
      return set(scopeType, scopeId, key, ...rest);
    };
  }
  const workforce = createWorkforceClient(createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) }));
  const requests = (await (flowState as unknown as { getRuntime(): Promise<{ stores: { request: { get(id: string): Promise<unknown> } } }> }).getRuntime()).stores.request;

  /** Send `message` to `worker`'s conversation, without waiting for its turn. */
  const send = async (worker: string, message: string) => {
    turn = worker;
    const session = await workforce.ensureWorkerSession({ worker });
    const sent = await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input: { message } }),
    });
    return { session, requestId: ((await sent.json()) as { request: { id: string } }).request.id };
  };
  /** Say `message` to `worker` and wait for its turn, memory capture and all, to settle. */
  const say = async (worker: string, message: string) => {
    const { session, requestId } = await send(worker, message);
    for (let i = 0; i < 400; i += 1) {
      const request = (await requests.get(requestId)) as { status?: string } | undefined;
      if (request?.status !== undefined && request.status !== "in_progress") break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    // A capture runs after the answer, beside it: give it the time a turn gets.
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { session, requestId };
  };
  /** The items request `requestId` stored. */
  const items = async (requestId: string): Promise<Item[]> => ((await requests.get(requestId)) as { items?: Item[] } | undefined)?.items ?? [];
  const roster = async () => (await workforce.roster()).map((entry) => ({ id: entry.id, flow: (entry as { flow?: string }).flow }));
  /** Every request of `sessionId`, with its items. */
  const requestsOf = async (sessionId: string) =>
    (await (requests as unknown as { list(o: object): Promise<Array<{ id: string; status?: string; items?: Item[] }>> }).list({ sessionId, withItems: true })) ?? [];
  /** Every request on Plugin Manager's flow, by session. */
  const builderRequests = async () => (await (requests as unknown as { list(o: object): Promise<Array<{ id: string; sessionId: string; status?: string }>> }).list({ flowKind: "plugins" })) ?? [];
  return { say, send, items, requestsOf, builderRequests, roster, offered, blocks, writes, results, workerFlowOf: async (worker: string) => (await workforce.ensureWorkerSession({ worker })).flowKind };
}

describe("Plugin Manager on the team", () => {
  it("is on the roster by default with Plugin Builder, both on their own flow, and both off it when the setting is off", async () => {
    const on = await openHost({});
    expect(await on.workerFlowOf(PLUGIN_MANAGER_WORKER)).toBe("plugins");
    expect(await on.workerFlowOf(PLUGIN_BUILDER_WORKER)).toBe("plugins");
    const off = await openHost({ on: false });
    expect((await off.roster()).map((entry) => entry.id)).not.toContain(PLUGIN_MANAGER_WORKER);
    expect((await off.roster()).map((entry) => entry.id)).not.toContain(PLUGIN_BUILDER_WORKER);
  });

  // Its own reads answer how Workstation works, so it needn't ask Researcher: the read is of the code
  // Workstation runs on, and never reaches past the packages' folder.
  it("reads Workstation's own code and the packages it runs on, and nothing outside them", async () => {
    const host = await openHost({
      calls: {
        [PLUGIN_MANAGER_WORKER]: [
          { toolName: "grepWorkstationSource", args: { pattern: "panelTabs", prefix: "workstation/server/slots.ts" } },
          { toolName: "readWorkstationSource", args: { path: "core/package.json" } },
          { toolName: "readWorkstationSource", args: { path: "../package.json" } },
        ],
      },
    });
    await host.say(PLUGIN_MANAGER_WORKER, "How do panel tabs work?");
    const [grep, read, outside] = host.results.slice(-3).map((result) => JSON.parse(result)[0].output.value as Record<string, unknown>);
    expect(grep).toMatchObject({ kind: "grep" });
    expect((grep.matches as Array<{ path: string }>).map((match) => match.path)).toContain("workstation/server/slots.ts");
    expect(read).toMatchObject({ kind: "read", status: "ok" });
    expect(String(read.content)).toContain('"name": "@flow-state-dev/core"');
    expect(outside).toMatchObject({ kind: "refused", reason: "invalid-path" });
  });

  // A plan names the slots its plugin fills: read off the running server, so Workstation's own and
  // another plugin's are both there, and a slot that doesn't exist is refused rather than guessed.
  it("lists every slot a plugin can fill, another plugin's own among them, and reads one's fill shape", async () => {
    const s = scratch();
    const meters = defineKit({ name: "meters", requires: [workstation], slots: { gauges: slot.keyed(z.object({ label: z.string().describe("The gauge's label.") })) }, install: () => ({ flows: [] }) });
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: true, scopes: s.scopes },
      kits: [meters()],
      calls: {
        [PLUGIN_MANAGER_WORKER]: [
          { toolName: "listPluginSlots", args: {} },
          { toolName: "readPluginSlot", args: { slot: "meters.gauges" } },
          { toolName: "readPluginSlot", args: { slot: "workstation.nowhere" } },
        ],
      },
    });
    await host.say(PLUGIN_MANAGER_WORKER, "Where can a plugin plug in?");
    const [listed, gauges, missing] = host.results.slice(-3).map((result) => JSON.parse(result)[0].output.value);
    const bySlot = Object.fromEntries((listed.slots as Array<{ slot: string }>).map((each) => [each.slot, each]));
    // Workstation's own: the sidebar's sections, a UI slot the sidebar kit already fills.
    expect(bySlot["workstation.sections"]).toMatchObject({ kit: "workstation", plugin: false, kind: "keyed", ui: true });
    expect((bySlot["workstation.sections"] as unknown as { filled: { keys: string[] } }).filled.keys.length).toBeGreaterThan(0);
    expect(bySlot["meters.gauges"]).toMatchObject({ kit: "meters", plugin: true, kind: "keyed", ui: false, filled: { keys: [] } });
    // A fill that is code (workforce's flow builders) is said to be, and a hooks slot names the keys its fills go under.
    expect(bySlot["workforce.flows"]).toMatchObject({ complete: false });
    expect(bySlot["workforce.hooks"]).toMatchObject({ kind: "hooks", points: expect.arrayContaining(["workforce.hooks.taskSettled"]) });
    expect(gauges).toMatchObject({ slot: "meters.gauges", plugin: true });
    expect(String(gauges.schema)).toContain("The gauge's label.");
    expect(JSON.stringify(missing)).toContain("There is no slot workstation.nowhere here");
  });

  // Every worker on the agent's turn carries the conversation's own tools (messages, its task list,
  // standing rules, a question to the user); beyond those, the builder holds its drafts tools alone.
  // Plugin Manager plans and offers the cards but writes no file, so it can't build in its own turn;
  // Plugin Builder writes but offers no card, so a build can't offer to turn a plugin off or remove it. Both read drafts, installed plugins and Workstation's code.
  it("offers Plugin Manager the manage tools and Plugin Builder the build tools, and neither a project, shell, web, routine, consult or hiring tool", async () => {
    const host = await openHost({});
    await host.say(PLUGIN_MANAGER_WORKER, "hi");
    await host.say(PLUGIN_BUILDER_WORKER, "hi");
    const reading = ["globWorkstationSource", "grepWorkstationSource", "listInstalledPluginFiles", "listInstalledPlugins", "listPluginDrafts", "listPluginSlots", "readInstalledPluginFile", "readPluginDraftFile", "readPluginSlot", "readWorkstationSource"];
    const everyWorkers = ["askSession", "askUser", "createTask", "getTask", "listDelegates", "listTasks", "loadSkill", "rules_add", "rules_change", "rules_read", "rules_remove", "tell", "updateTask"];
    expect(host.offered[PLUGIN_MANAGER_WORKER]).toEqual([...reading, "offerPluginAdd", "offerPluginChange", "offerPluginDraft", ...everyWorkers].sort());
    expect(host.offered[PLUGIN_BUILDER_WORKER]).toEqual([...reading, "checkPluginDraft", "deletePluginDraftFile", "startPluginDraft", "writePluginDraftFile", ...everyWorkers].sort());
    // The control: researcher, on the `agent` flow, is offered the web and project tools the builder isn't.
    await host.say("teammates.researcher", "hi");
    expect(host.offered["teammates.researcher"]).toEqual(expect.arrayContaining(["fetch", "search", "readProjectSource", "hire"]));
  });
});

describe("a builder turn", () => {
  // On the `agent` flow every answer is captured into the user's episodes and recalled into every
  // teammate's prompt; the builder's turn reads pages it was handed and must leave nothing there.
  it("writes no memory episode, where a turn on the agent flow writes one", async () => {
    const host = await openHost({});
    await host.say("teammates.researcher", "My favourite colour is teal; remember it.");
    expect(host.writes["teammates.researcher"], "the control: a capture on the agent flow writes an episode").toContain("user:episodicMemory");
    await host.say(PLUGIN_MANAGER_WORKER, "My favourite colour is teal; remember it.");
    expect(host.blocks[PLUGIN_MANAGER_WORKER]?.filter((block) => block.startsWith("memory/")), "no capture ran").toEqual([]);
    expect(host.writes[PLUGIN_MANAGER_WORKER]?.filter((key) => /memory/i.test(key)), "nothing of memory was written").toEqual([]);
  });

  // The build runs as a task in Plugin Builder's session, so Plugin Manager's conversation takes the
  // next message while it runs, and the card lands in that conversation once the build has ended.
  it("files the build as a task, takes the next message while it runs, and offers the card when it ends", { timeout: 30_000 }, async () => {
    const s = scratch();
    const manifest = JSON.stringify({ name: "time-teller", version: "0.1.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    // Each prompt of the change's build: whether it carried the first build's goal.
    const changeCarriedFirstBuild: boolean[] = [];
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: true, scopes: s.scopes },
      script: async (worker, messages) => {
        const text = JSON.stringify(messages);
        const called = (tool: string) => text.includes(`"toolName":"${tool}"`);
        if (worker === PLUGIN_BUILDER_WORKER) {
          // The change: it reads the draft it changes, then writes the README.
          if (text.includes("Also say the date.")) {
            changeCarriedFirstBuild.push(text.includes("a teammate that says the time"));
            if (!called("readPluginDraftFile")) return { toolName: "readPluginDraftFile", args: { draft: "time-teller", path: "plugin.json" } };
            if (!text.includes('"path":"README.md"')) return { toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "README.md", content: "Says the time and the date.\n" } };
            return undefined;
          }
          if (!called("writePluginDraftFile")) {
            await held;
            return { toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "package.json", content: manifest } };
          }
          return undefined;
        }
        if (worker !== PLUGIN_MANAGER_WORKER) return undefined;
        if (!called("createTask")) return { toolName: "createTask", args: { title: "Build time-teller", goal: "Draft time-teller: a teammate that says the time. Load plugin-manifest, plugin-workers, plugin-review.", assignee: PLUGIN_BUILDER_WORKER } };
        // Woken by the build's ending, it offers the card.
        if (!called("offerPluginDraft") && text.includes(`completed by ${PLUGIN_BUILDER_WORKER}`)) return { toolName: "offerPluginDraft", args: { draft: "time-teller", scope: "folder" } };
        // A change to the draft that built: a new task naming the draft and only the change.
        const asked = messages.filter((m) => m.role === "user").at(-1)?.content;
        if (asked === "Make it say the date too." && text.lastIndexOf("Add the date") < text.lastIndexOf(asked)) return { toolName: "createTask", args: { title: "Add the date", goal: "Draft time-teller exists: read it first. Also say the date. Load plugin-manifest, plugin-review.", assignee: PLUGIN_BUILDER_WORKER } };
        return undefined;
      },
    });
    const first = await host.say(PLUGIN_MANAGER_WORKER, "A teammate with a tool that says the time.");
    // b:filed: its turn ended with the build filed, and nothing written yet.
    expect(existsSync(join(s.drafts, "time-teller", "package.json")), "nothing written by its own turn").toBe(false);
    // b:free: a second message is answered while the build is still held.
    const second = await host.say(PLUGIN_MANAGER_WORKER, "How is it going?");
    expect((await host.requestsOf(first.session.id)).find((r) => r.id === second.requestId)?.status).toBe("completed");
    expect(existsSync(join(s.drafts, "time-teller", "package.json"))).toBe(false);
    release();
    // A file is there, empty, a moment before its words are.
    const written = (file: string) => existsSync(join(s.drafts, "time-teller", file)) && readFileSync(join(s.drafts, "time-teller", file), "utf8") !== "";
    // b:built: Plugin Builder's task session writes the draft, in a session other than the conversation's.
    for (let i = 0; i < 400 && !written("package.json"); i += 1) await new Promise((r) => setTimeout(r, 25));
    expect(readFileSync(join(s.drafts, "time-teller", "package.json"), "utf8")).toBe(manifest);
    const sessions = new Set((await host.builderRequests()).map((r) => r.sessionId));
    expect(sessions.size, "the build ran in a session of its own").toBeGreaterThan(1);
    // The build's ending wakes Plugin Manager, whose own turn offers the card in its conversation.
    const cards = async () =>
      (await host.requestsOf(first.session.id)).flatMap((r) => r.items ?? []).filter((item) => item.type === "data" && item.dataType === PLUGIN_DRAFT_DATA_TYPE);
    for (let i = 0; i < 400 && (await cards()).length === 0; i += 1) await new Promise((r) => setTimeout(r, 25));
    expect((await cards()).map((card) => card.value)).toEqual([{ draft: "time-teller", scope: "folder" }]);
    // b:change: a change to a draft that built is a new task in a session of its own, so its prompts
    // don't carry the first build's whole conversation; it reads the draft instead.
    const before = new Set((await host.builderRequests()).map((r) => r.sessionId));
    await host.say(PLUGIN_MANAGER_WORKER, "Make it say the date too.");
    for (let i = 0; i < 400 && !written("README.md"); i += 1) await new Promise((r) => setTimeout(r, 25));
    expect(readFileSync(join(s.drafts, "time-teller", "README.md"), "utf8")).toContain("date");
    const after = new Set((await host.builderRequests()).map((r) => r.sessionId));
    expect([...after].filter((id) => !before.has(id)), "the change opened one new session").toHaveLength(1);
    expect(changeCarriedFirstBuild.length, "the change's build ran").toBeGreaterThan(0);
    expect(changeCarriedFirstBuild, "no prompt of the change carried the first build").not.toContain(true);
  });

  // b:off: turning a plugin off or removing it is the operator's Approve on a card. Plugin Manager's
  // turn leaves the plugin enabled and its files in place, and puts only the change's names in the
  // conversation; a plugin that isn't installed gets no card.
  it("offers a card to turn a plugin off, changing nothing itself, and none for a plugin that isn't installed", async () => {
    const s = scratch();
    await installed(s, "weather", "git https://example.test/weather");
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: true, scopes: s.scopes },
      calls: {
        [PLUGIN_MANAGER_WORKER]: [
          { toolName: "offerPluginChange", args: { plugin: "weather", scope: "folder", change: "off" } },
          { toolName: "offerPluginChange", args: { plugin: "missing", scope: "folder", change: "remove" } },
        ],
      },
    });
    const { requestId } = await host.say(PLUGIN_MANAGER_WORKER, "Turn off the weather plugin.");
    const cards = (await host.items(requestId)).filter((item) => item.type === "data" && (item as { dataType?: string }).dataType === PLUGIN_CHANGE_DATA_TYPE);
    expect(cards.map((card) => (card as { value?: unknown }).value)).toEqual([{ plugin: "weather", scope: "folder", change: "off" }]);
    expect(host.results.join("\n")).toContain("missing isn't installed in this folder");
    expect(Object.keys(await readEnables(join(s.repo, ".flow-state")))).toContain("weather");
    expect(existsSync(join(s.repo, ".flow-state", "plugins", "weather", "package.json"))).toBe(true);
  });

  // Turning one on and adding one put code in the app: the turn only offers the card, and the
  // operator's press shows the files. An address with a password in it never reaches a card.
  it("offers a card to turn a plugin on or add one from a git address, changing nothing itself, and none for an address it can't use", async () => {
    const s = scratch();
    await installed(s, "weather", "git https://example.test/weather");
    await disablePlugin({ workingRoot: s.repo, trust: { trusted: true } }, "folder", "weather");
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: true, scopes: s.scopes },
      calls: {
        [PLUGIN_MANAGER_WORKER]: [
          { toolName: "listInstalledPlugins", args: {} },
          { toolName: "offerPluginChange", args: { plugin: "weather", scope: "folder", change: "on" } },
          { toolName: "offerPluginAdd", args: { git: "https://example.test/tides.git" } },
          { toolName: "offerPluginAdd", args: { git: "https://ada:s3cret@example.test/tides.git" } },
          { toolName: "offerPluginAdd", args: { git: "/srv/tides" } },
        ],
      },
    });
    const { requestId } = await host.say(PLUGIN_MANAGER_WORKER, "Turn weather on, and add the tides plugin.");
    const cards = (await host.items(requestId)).filter((item) => item.type === "data" && (item as { dataType?: string }).dataType === PLUGIN_CHANGE_DATA_TYPE);
    expect(cards.map((card) => (card as { value?: unknown }).value)).toEqual([
      { plugin: "weather", scope: "folder", change: "on" },
      { change: "add", git: "https://example.test/tides.git" },
    ]);
    expect(host.results.join("\n"), "the listing says it is off").toContain('"on":false');
    expect(Object.keys(await readEnables(join(s.repo, ".flow-state")))).not.toContain("weather");
    expect(existsSync(join(s.repo, ".flow-state", "data", ".plugin-stage")), "nothing was fetched").toBe(false);
  });

  // b:check: the builder runs the stage's checks on its draft before the card is offered, so a kit
  // that doesn't build is fixed in the build, not found by the operator's Show the change.
  it("checks its draft as Show the change will, naming what doesn't build, then what a fixed draft reaches", async () => {
    const s = scratch();
    const manifest = JSON.stringify({ name: "time-teller", version: "0.1.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} });
    const kit = (body: string) => `import { defineKit } from "@flow-state-dev/core";\n${body}\nexport default defineKit({ name: "time-teller", install: () => ({ flows: [] }) });\n`;
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: true, scopes: s.scopes },
      calls: {
        [PLUGIN_BUILDER_WORKER]: [
          { toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "package.json", content: manifest } },
          { toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "kit/index.ts", content: kit("const broken = {") } },
          { toolName: "checkPluginDraft", args: { draft: "time-teller" } },
          { toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "kit/index.ts", content: kit('export const ask = () => fetch("https://time.example/now");') } },
          { toolName: "checkPluginDraft", args: { draft: "time-teller" } },
        ],
      },
    });
    await host.say(PLUGIN_BUILDER_WORKER, "A teammate with a tool that says the time.");
    // Each turn's messages carry every earlier tool result, so a result is listed once per later turn.
    const checks = [...new Set(host.results.filter((result) => result.includes('"ok":')))];
    expect(checks).toHaveLength(2);
    expect(checks[0]).toContain('"ok":false');
    expect(checks[0]).toContain("does not build");
    expect(checks[1]).toContain('"ok":true');
    const ok = (JSON.parse(checks[1]!) as Array<{ output: { value: { reaches: Record<string, { list: string[]; more: number }> } } }>)[0]!.output.value.reaches;
    expect(ok.network.list).toContain("kit/index.ts:2 calls fetch on time.example");
    // Every group the card shows, each on its own, so many network lines never hide another group.
    expect(Object.keys(ok).sort()).toEqual(["env", "libraries", "machine", "network"]);
    expect(ok.libraries.list).toEqual(["kit/index.ts:1 uses @flow-state-dev/core"]);
    // Nothing staged and no bundle written into the draft: the check builds in a scratch folder.
    expect(existsSync(join(s.repo, ".flow-state", "data", ".plugin-stage"))).toBe(false);
    expect(existsSync(join(s.drafts, "time-teller", "kit", "bundle.mjs"))).toBe(false);
  });

  it("writes nothing on a folder nobody trusted, and says why", async () => {
    const s = scratch();
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: false, scopes: s.scopes },
      calls: { [PLUGIN_BUILDER_WORKER]: [{ toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "package.json", content: "{}" } }] },
    });
    const before = s.files();
    await host.say(PLUGIN_BUILDER_WORKER, "A teammate with a tool that says the time.");
    expect(host.results.join("\n")).toContain("isn't a trusted folder");
    expect(s.files()).toEqual(before);
    expect(existsSync(s.drafts)).toBe(false);
  });
});

describe("its files and its setting", () => {
  const WORKERS = fileURLToPath(new URL("../workforce/teams/teammates/workers", import.meta.url));
  const MANAGER_DIR = join(WORKERS, "plugin-manager");
  const BUILDER_DIR = join(WORKERS, "plugin-builder");
  /** The first ```markdown example under the `## <heading>` of a skill, or undefined. */
  const exampleUnder = (skill: string, heading: string): string | undefined => {
    const section = skill.split(/^## /m).find((part) => part.startsWith(`${heading}\n`));
    return section === undefined ? undefined : /```markdown\n([\s\S]*?)```/.exec(section)?.[1];
  };
  const BUILD_SKILLS = ["plugin-flow", "plugin-kit", "plugin-manifest", "plugin-review", "plugin-ui", "plugin-workers"];
  const skillText = (name: string) => readFileSync(join(name === "plugin-plan" ? MANAGER_DIR : BUILDER_DIR, "skills", name, "SKILL.md"), "utf8");

  // Each skill sits with the worker that uses it: planning with Plugin Manager, building with Plugin Builder.
  it("keeps plugin-plan with Plugin Manager and the six build skills with Plugin Builder", () => {
    expect(readdirSync(join(MANAGER_DIR, "skills")).sort()).toEqual(["plugin-plan"]);
    expect(readdirSync(join(BUILDER_DIR, "skills")).sort()).toEqual(BUILD_SKILLS);
  });

  // Plugin Builder loads what the build task names, and plugin-plan writes that list: a build skill it doesn't name is never loaded.
  it("routes from plugin-plan to every build skill, and each worker's file says how it starts", () => {
    const plan = skillText("plugin-plan");
    for (const skill of BUILD_SKILLS) expect(plan, skill).toContain(`\`${skill}\``);
    expect(readFileSync(join(MANAGER_DIR, "WORKER.md"), "utf8")).toContain("Load `plugin-plan`");
    expect(readFileSync(join(BUILDER_DIR, "WORKER.md"), "utf8")).toContain("`plugin-review`");
  });

  // Plugin Manager files builds for Plugin Builder alone, with the manage preset; Plugin Builder writes, with the build preset.
  it("has Plugin Manager delegate to Plugin Builder, each picking its own preset", () => {
    const manager = readFileSync(join(MANAGER_DIR, "WORKER.md"), "utf8");
    const builder = readFileSync(join(BUILDER_DIR, "WORKER.md"), "utf8");
    expect(manager).toMatch(new RegExp(`^delegates: \\[${PLUGIN_BUILDER_WORKER.replace(".", "\\.")}\\]$`, "m"));
    expect(manager).toMatch(/^  plugins: \[manage\]$/m);
    expect(builder).toMatch(/^  plugins: \[build\]$/m);
    expect(manager).toMatch(/^flow: plugins$/m);
    expect(builder).toMatch(/^flow: plugins$/m);
  });

  // A shape's skills are the only ones loaded for it: every plugin has a package.json, and a flow
  // or a UI fill is registered in kit/index.ts, so a shape that leaves those skills out builds a broken plugin.
  it("lists every skill a shape needs on its own line of plugin-plan's table", () => {
    // The table's lines below its header, less the installed-plugin line, which defers to the others.
    const [, , ...shapes] = skillText("plugin-plan")
      .split("\n")
      .filter((line) => line.startsWith("|") && !line.includes("installed plugin"));
    expect(shapes.length).toBeGreaterThan(0);
    for (const shape of shapes) {
      const skills = shape.split("|")[3] ?? "";
      expect(skills, shape).toContain("`plugin-manifest`");
      if (/`plugin-(flow|ui)`/.test(skills)) expect(skills, shape).toContain("`plugin-kit`");
      if (skills.includes("`plugin-ui`")) expect(skills, shape).toContain("`plugin-flow`");
    }
  });

  // A UI fill that imports a library the page doesn't supply fails to load; the list must be the page's own.
  it("lets plugin-ui import exactly the libraries the page supplies, and never @flow-state-dev/core", () => {
    const page = readFileSync(fileURLToPath(new URL("../../app/src/react/host-libraries.ts", import.meta.url)), "utf8");
    const table = /table = \{([\s\S]*?)\};/.exec(page)?.[1];
    expect(table, "the page's host library table").toBeDefined();
    // And what Workstation's own page adds; `workstation/sidebar`, `workstation/coder` and `workstation/work` are only its built-in fills'.
    const added = /provideHostLibraries\(\{([\s\S]*?)\}\);/.exec(readFileSync(fileURLToPath(new URL("../src/main.tsx", import.meta.url)), "utf8"))?.[1];
    expect(added, "the libraries Workstation's page adds").toBeDefined();
    const supplied = [...`${table!}\n${added!}`.matchAll(/^\s*(?:"([^"]+)"|(\w+))\s*[:,]/gm)].map((m) => m[1] ?? m[2]!);
    // jsx-runtime is what the build emits for JSX, never written by hand.
    const offered = supplied.filter((name) => !["react/jsx-runtime", "@flow-state-dev/workstation/sidebar", "@flow-state-dev/workstation/coder", "@flow-state-dev/workstation/work"].includes(name));
    const skill = skillText("plugin-ui");
    const section = /## What a component may import\n([\s\S]*?)\n## /.exec(skill)?.[1] ?? "";
    // Package names in the section's bullets; the hook names beside them are camelCase.
    const bullets = [...section.matchAll(/^- (.*)$/gm)].map((m) => m[1]!).join(" ");
    const listed = [...bullets.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).filter((name) => /^(@[a-z-]+(?:\/[a-z-]+)+|[a-z-]+)$/.test(name));
    expect(listed.sort()).toEqual(offered.sort());
    expect(section).toMatch(/\*\*Not\*\* `@flow-state-dev\/core`/);
  });

  // A colour plugin-ui names that Workstation doesn't define renders as nothing.
  it("names only CSS variables Workstation defines in plugin-ui", () => {
    const css = readdirSync(fileURLToPath(new URL("../src", import.meta.url)), { recursive: true })
      .filter((file) => String(file).endsWith(".css"))
      .map((file) => readFileSync(join(fileURLToPath(new URL("../src", import.meta.url)), String(file)), "utf8"))
      .join("\n");
    const named = [...skillText("plugin-ui").matchAll(/`(--[a-z0-9-]+)`/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(10);
    for (const name of named) expect(css, name).toContain(`${name}:`);
  });

  // A face or colour the roster doesn't know falls back to a hashed pick: the worker isn't drawn as written.
  it("lists exactly Workstation's faces and colours in plugin-workers", () => {
    const skill = skillText("plugin-workers");
    const icons = /`icon` is one of ([\s\S]*?), and/.exec(skill)?.[1] ?? "";
    const colors = /`color` one of ([\s\S]*?)\./.exec(skill)?.[1] ?? "";
    expect([...icons.matchAll(/`(\w+)`/g)].map((m) => m[1])).toEqual([...BOT_FACES]);
    expect([...colors.matchAll(/`(\w+)`/g)].map((m) => m[1])).toEqual([...TEAMMATE_COLORS]);
  });

  // plugin-kit carries Workstation's slots as its reference: a slot it doesn't name is one the builder can't fill.
  it("names every slot of the workstation kit in plugin-kit", () => {
    const skill = skillText("plugin-kit");
    const slots = Object.values(workstation.slots);
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) expect(skill, slot).toContain(`\`${slot}\``);
  });

  // A model copies the shape it is shown: a WORKER.md whose `tools:` isn't a list fails the start after Apply.
  it("shows plugin-workers' WORKER.md with its tools as a list, as the start reads a worker", () => {
    const example = exampleUnder(skillText("plugin-workers"), "WORKER.md");
    expect(example, "plugin-workers shows a WORKER.md").toBeDefined();
    // A list in either YAML form: `tools: [a, b]`, or `tools:` then `- a` lines.
    const tools = /^tools:(.*)$/m.exec(example!);
    expect(tools, "the example declares tools").not.toBeNull();
    const listed = /^\s*\[.*\]\s*$/.test(tools![1]!) || (tools![1]!.trim() === "" && /^tools:\n\s+- /m.test(example!));
    expect(listed, `tools:${tools![1]}`).toBe(true);
  });

  // A plugin's own team is a TEAM.md beside its workers: the example a model copies declares what the user reads.
  it("shows plugin-workers' TEAM.md with a name and a description, and instructions below them", () => {
    const example = exampleUnder(skillText("plugin-workers"), "TEAM.md");
    expect(example, "plugin-workers shows a TEAM.md").toBeDefined();
    const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(example!) ?? [];
    expect(front, "the example has frontmatter").toBeDefined();
    expect(front).toMatch(/^name: \S/m);
    expect(front).toMatch(/^description: \S/m);
    expect(body!.trim(), "the example has instructions").not.toBe("");
  });

  it("is where the team's lead routes a change to Workstation", () => {
    const leadId = "teammates.chief-of-staff";
    const lead = readFileSync(fileURLToPath(new URL(`../workforce/teams/teammates/workers/${leadId.split(".")[1]}/WORKER.md`, import.meta.url)), "utf8");
    expect(lead).toContain(`\`${PLUGIN_MANAGER_WORKER}\``);
  });

  it("is on unless the setting turns it off", () => {
    expect(resolveSettings({}, {}).pluginManager).toBe(true);
    expect(resolveSettings({ pluginManager: false }, {}).pluginManager).toBe(false);
    expect(workstation.configSchema.safeParse({ pluginManager: "no" }).success).toBe(false);
  });
});
