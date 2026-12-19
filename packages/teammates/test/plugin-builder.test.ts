/**
 * Plugin Builder writes plugins as drafts, and only there. What each case guards:
 *
 * - **Confined drafts.** The drafts place opens on the fixed `.flow-state/data/.plugin-drafts/`,
 *   never on a name the model chose: a draft name or path with `..`, an absolute one, a hidden
 *   file, the host-built bundle, or a settings, keys or trust name is refused with nothing written
 *   anywhere. Opened on the model's name (the `unconfined-name` control), `..` walks out of it.
 * - **Any installed plugin can change in place.** A draft started from an installed plugin under its
 *   own name, an imported one included, copies its files to change it in place; under a new name it
 *   is a separate copy. The installed plugin itself is untouched until Apply.
 * - **No shared memory.** The builder runs on its own `plugin-builder` worker flow, so its turn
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
import { enablePlugin, pluginDraftsDir } from "@flow-state-dev/app/host";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openTeammates } from "../host.mts";
import { teammates } from "../kit.mts";
import { resolveSettings } from "../server/kit.ts";
import { type PluginBuilderFolder } from "../server/plugin-builder.ts";
import { PLUGIN_BUILDER_WORKER } from "../src/lib/plugin-draft.ts";
import { deleteDraftFile, installedPlugins, readDraftFile, readInstalledFile, startDraft, writeDraftFile, type PluginScope } from "../server/plugin-drafts.ts";
import { PLUGIN_DRAFT_DATA_TYPE } from "../src/lib/plugin-draft.ts";
import { BOT_FACES, TEAMMATE_COLORS } from "../src/lib/looks.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

/** A scratch home and a folder in a git repository, and every file under the scratch root. */
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "teammates-plugin-builder-"));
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
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ name, version: "1.0.0", host: { "flow-state-dev": ">=0.7.0 <0.8.0" } }));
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

  it("refuses a plugin.json that names another plugin, so a draft never installs over one", async () => {
    const s = scratch();
    await expect(writeDraftFile(s.repo, "time-teller", "plugin.json", JSON.stringify({ name: "decision-log", version: "1.0.0" }))).rejects.toThrow(/"name" is the draft's, "time-teller"/);
    expect(existsSync(join(s.drafts, "time-teller"))).toBe(false);
  });
});

describe("an installed plugin", () => {
  it("imported from elsewhere changes in place under its own name, and its installed files stay untouched until Apply", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    const same = await startDraft(s.repo, s.scopes, "weather", { plugin: "weather", scope: "folder" });
    expect(same.files).toEqual(["kit/index.ts", "plugin.json"]);
    expect(JSON.parse(readFileSync(join(s.drafts, "weather", "plugin.json"), "utf8")).name).toBe("weather");
    await expect(writeDraftFile(s.repo, "weather", "kit/index.ts", "export default 2;\n")).resolves.toMatchObject({ created: false });
    expect(readFileSync(join(s.repo, ".flow-state", "plugins", "weather", "kit", "index.ts"), "utf8")).toBe("export default 1;\n");
  });

  it("copied under a new name is renamed and leaves out the bundle and hidden files", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    const copy = await startDraft(s.repo, s.scopes, "my-weather", { plugin: "weather", scope: "folder" });
    expect(copy.files).toEqual(["kit/index.ts", "plugin.json"]);
    expect(JSON.parse(readFileSync(join(s.drafts, "my-weather", "plugin.json"), "utf8")).name).toBe("my-weather");
    expect(readFileSync(join(s.repo, ".flow-state", "plugins", "weather", "plugin.json"), "utf8")).toContain('"weather"');
  });

  it("with a plugin.json that doesn't read is refused before any file is copied, so no half-made draft is left", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    writeFileSync(join(s.repo, ".flow-state", "plugins", "weather", "plugin.json"), "{ not json");
    await expect(startDraft(s.repo, s.scopes, "my-weather", { plugin: "weather", scope: "folder" })).rejects.toThrow(/plugin\.json that doesn't read/);
    expect(existsSync(join(s.drafts, "my-weather"))).toBe(false);
  });

  it("holding a file that isn't text is refused, so the copy never damages it", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    writeFileSync(join(s.repo, ".flow-state", "plugins", "weather", "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00]));
    await expect(startDraft(s.repo, s.scopes, "my-weather", { plugin: "weather", scope: "folder" })).rejects.toThrow(/icon\.png, which isn't text/);
    expect(existsSync(join(s.drafts, "my-weather"))).toBe(false);
  });

  it("shipped with its kit built and no source is refused, since the draft would lose its code", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    rmSync(join(s.repo, ".flow-state", "plugins", "weather", "kit", "index.ts"));
    await expect(startDraft(s.repo, s.scopes, "weather", { plugin: "weather", scope: "folder" })).rejects.toThrow(/no kit\/index\.ts/);
    expect(existsSync(join(s.drafts, "weather"))).toBe(false);
  });

  it("Plugin Builder wrote changes in place, under its own name", async () => {
    const s = scratch();
    await installed(s, "time-teller", "plugin-builder:time-teller");
    expect((await installedPlugins(s.scopes)).find((plugin) => plugin.name === "time-teller")?.builtByPluginBuilder).toBe(true);
    await expect(writeDraftFile(s.repo, "time-teller", "kit/index.ts", "export default 2;\n")).resolves.toMatchObject({ created: true });
  });

  it("reads as an example, never its secrets", async () => {
    const s = scratch();
    await installed(s, "weather", "weather-1.0.0.fsd-plugin");
    expect((await readInstalledFile(s.scopes, "folder", "weather", "kit/index.ts")).content).toBe("export default 1;\n");
    await expect(readInstalledFile(s.scopes, "folder", "weather", ".env")).rejects.toThrow(/hidden/);
    await expect(readInstalledFile(s.scopes, "folder", "../weather", "plugin.json")).rejects.toThrow();
  });
});

type Item = { type?: string; dataType?: string; value?: unknown };

/**
 * The lab's host in process, its model scripted: each worker's answer step calls `calls[worker]`
 * (in order, one per step) and then answers. Every block a model call is made for is recorded,
 * by the worker whose turn it was, so a memory capture is seen as the call it makes.
 */
async function openHost(options: { folder?: PluginBuilderFolder; on?: boolean; calls?: Record<string, Array<{ toolName: string; args: Record<string, unknown> }>> }) {
  const data = mkdtempSync(join(tmpdir(), "teammates-plugin-builder-host-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  let turn = "?";
  let ids = 0;
  const offered: Record<string, string[]> = {};
  const blocks: Record<string, string[]> = {};
  const results: string[] = [];
  const answer = (block: string | undefined, o: { tools?: Array<{ name: string }>; messages?: Array<{ role?: string; content?: unknown }> }) => {
    (blocks[turn] ??= []).push(block ?? "?");
    // A worker with skills answers on the answer's twin that carries the skill-loading tool.
    // Memory's observer, asked by a capture: one fact worth keeping, so a capture writes an episode.
    if (block === "memory/observe") return { text: JSON.stringify({ items: [{ subject: "user", content: "The user's favourite colour is teal.", importance: 0.9, durability: "permanent", category: "preference" }] }), finishReason: "stop" as const };
    if (block === undefined || !block.startsWith("agent-answer")) return { text: "{}", finishReason: "stop" as const };
    offered[turn] = (o.tools ?? []).map((t) => t.name).sort();
    const done = (o.messages ?? []).filter((m) => m.role === "tool").length;
    results.push(...(o.messages ?? []).filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content)));
    const call = options.calls?.[turn]?.[done];
    if (call === undefined) return { text: "ok", finishReason: "stop" as const };
    return { toolCalls: [{ toolCallId: `call_${++ids}`, ...call }], finishReason: "tool-calls" as const };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: never) => answer(block, o),
    async *streamStep(o: never) {
      const result = answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of ("toolCalls" in result ? result.toolCalls : undefined) ?? []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    },
  });
  const flowState = await openTeammates({
    store: join(data, "teammates.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    pluginBuilder: { ...(options.on === undefined ? {} : { on: options.on }), ...(options.folder === undefined ? {} : { folder: options.folder }) },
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

  /** Say `message` to `worker` and wait for its turn, memory capture and all, to settle. */
  const say = async (worker: string, message: string) => {
    turn = worker;
    const session = await workforce.ensureWorkerSession({ worker });
    const sent = await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input: { message } }),
    });
    const requestId = ((await sent.json()) as { request: { id: string } }).request.id;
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
  return { say, items, roster, offered, blocks, writes, results, workerFlowOf: async (worker: string) => (await workforce.ensureWorkerSession({ worker })).flowKind };
}

describe("Plugin Builder on the team", () => {
  it("is on the roster by default, on its own flow, and off it when the setting is off", async () => {
    const on = await openHost({});
    expect(await on.workerFlowOf(PLUGIN_BUILDER_WORKER)).toBe("plugin-builder");
    const off = await openHost({ on: false });
    expect((await off.roster()).map((entry) => entry.id)).not.toContain(PLUGIN_BUILDER_WORKER);
  });

  // Every worker on the agent's turn carries the conversation's own tools (messages, its task list,
  // standing rules, a question to the user); beyond those, the builder holds its drafts tools alone.
  it("is offered its drafts tools, and no project, shell, web, routine, consult or hiring tool", async () => {
    const host = await openHost({});
    await host.say(PLUGIN_BUILDER_WORKER, "hi");
    const drafts = ["deletePluginDraftFile", "listInstalledPluginFiles", "listInstalledPlugins", "listPluginDrafts", "offerPluginDraft", "readInstalledPluginFile", "readPluginDraftFile", "startPluginDraft", "writePluginDraftFile"];
    const everyWorkers = ["askSession", "askUser", "createTask", "getTask", "listDelegates", "listTasks", "loadSkill", "rules_add", "rules_change", "rules_read", "rules_remove", "tell", "updateTask"];
    expect(host.offered[PLUGIN_BUILDER_WORKER]).toEqual([...drafts, ...everyWorkers].sort());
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
    await host.say(PLUGIN_BUILDER_WORKER, "My favourite colour is teal; remember it.");
    expect(host.blocks[PLUGIN_BUILDER_WORKER]?.filter((block) => block.startsWith("memory/")), "no capture ran").toEqual([]);
    expect(host.writes[PLUGIN_BUILDER_WORKER]?.filter((key) => /memory/i.test(key)), "nothing of memory was written").toEqual([]);
  });

  it("writes its draft on a trusted folder, and puts the card's { draft, scope } in the conversation, nothing else", async () => {
    const s = scratch();
    const manifest = JSON.stringify({ name: "time-teller", version: "0.1.0", host: { "flow-state-dev": ">=0.7.0 <0.8.0" } });
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: true, scopes: s.scopes },
      calls: {
        [PLUGIN_BUILDER_WORKER]: [
          { toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "plugin.json", content: manifest } },
          { toolName: "offerPluginDraft", args: { draft: "time-teller", scope: "folder" } },
        ],
      },
    });
    const { requestId } = await host.say(PLUGIN_BUILDER_WORKER, "A teammate with a tool that says the time.");
    expect(readFileSync(join(s.drafts, "time-teller", "plugin.json"), "utf8")).toBe(manifest);
    const cards = (await host.items(requestId)).filter((item) => item.type === "data" && item.dataType === PLUGIN_DRAFT_DATA_TYPE);
    expect(cards.map((card) => card.value)).toEqual([{ draft: "time-teller", scope: "folder" }]);
  });

  it("writes nothing on a folder nobody trusted, and says why", async () => {
    const s = scratch();
    const host = await openHost({
      folder: { workingRoot: s.repo, trusted: false, scopes: s.scopes },
      calls: { [PLUGIN_BUILDER_WORKER]: [{ toolName: "writePluginDraftFile", args: { draft: "time-teller", path: "plugin.json", content: "{}" } }] },
    });
    const before = s.files();
    await host.say(PLUGIN_BUILDER_WORKER, "A teammate with a tool that says the time.");
    expect(host.results.join("\n")).toContain("isn't a trusted folder");
    expect(s.files()).toEqual(before);
    expect(existsSync(s.drafts)).toBe(false);
  });
});

describe("its files and its setting", () => {
  const WORKER_DIR = fileURLToPath(new URL("../workforce/teams/teammates/workers/plugin-builder", import.meta.url));

  const SKILLS = ["plugin-flow", "plugin-kit", "plugin-manifest", "plugin-plan", "plugin-review", "plugin-ui", "plugin-workers"];
  const skillText = (name: string) => readFileSync(join(WORKER_DIR, "skills", name, "SKILL.md"), "utf8");

  // The set is fixed: a skill added or renamed is a decision, and plugin-plan must route to it.
  it("ships exactly its seven skills", () => {
    expect(readdirSync(join(WORKER_DIR, "skills")).sort()).toEqual(SKILLS);
  });

  // The builder loads plugin-plan first and only what it names: a skill plugin-plan doesn't name is never loaded.
  it("routes from plugin-plan to every other skill, and WORKER.md loads plugin-plan first", () => {
    const plan = skillText("plugin-plan");
    for (const skill of SKILLS.filter((name) => name !== "plugin-plan" && name !== "plugin-review")) expect(plan, skill).toContain(`\`${skill}\``);
    const worker = readFileSync(join(WORKER_DIR, "WORKER.md"), "utf8");
    expect(worker).toContain("`plugin-plan` first");
    expect(worker).toContain("`plugin-review`");
  });

  // A shape's skills are the only ones loaded for it: every plugin has a plugin.json, and a flow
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
    const supplied = [...table!.matchAll(/^\s*(?:"([^"]+)"|(\w+))\s*[:,]/gm)].map((m) => m[1] ?? m[2]!);
    // jsx-runtime is what the build emits for JSX, never written by hand.
    const offered = supplied.filter((name) => name !== "react/jsx-runtime");
    const skill = skillText("plugin-ui");
    const section = /## What a component may import\n([\s\S]*?)\n## /.exec(skill)?.[1] ?? "";
    // Package names in the section's bullets; the hook names beside them are camelCase.
    const bullets = [...section.matchAll(/^- (.*)$/gm)].map((m) => m[1]!).join(" ");
    const listed = [...bullets.matchAll(/`([^`]+)`/g)].map((m) => m[1]!).filter((name) => /^(@[a-z-]+\/[a-z-]+|[a-z-]+)$/.test(name));
    expect(listed.sort()).toEqual(offered.sort());
    expect(section).toMatch(/\*\*Not\*\* `@flow-state-dev\/core`/);
  });

  // A colour plugin-ui names that Teammates doesn't define renders as nothing.
  it("names only CSS variables Teammates defines in plugin-ui", () => {
    const css = readdirSync(fileURLToPath(new URL("../src", import.meta.url)), { recursive: true })
      .filter((file) => String(file).endsWith(".css"))
      .map((file) => readFileSync(join(fileURLToPath(new URL("../src", import.meta.url)), String(file)), "utf8"))
      .join("\n");
    const named = [...skillText("plugin-ui").matchAll(/`(--[a-z0-9-]+)`/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(10);
    for (const name of named) expect(css, name).toContain(`${name}:`);
  });

  // A face or colour the roster doesn't know falls back to a hashed pick: the worker isn't drawn as written.
  it("lists exactly Teammates' faces and colours in plugin-workers", () => {
    const skill = skillText("plugin-workers");
    const icons = /`icon` is one of ([\s\S]*?), and/.exec(skill)?.[1] ?? "";
    const colors = /`color` one of ([\s\S]*?)\./.exec(skill)?.[1] ?? "";
    expect([...icons.matchAll(/`(\w+)`/g)].map((m) => m[1])).toEqual([...BOT_FACES]);
    expect([...colors.matchAll(/`(\w+)`/g)].map((m) => m[1])).toEqual([...TEAMMATE_COLORS]);
  });

  // plugin-kit carries Teammates' slots as its reference: a slot it doesn't name is one the builder can't fill.
  it("names every slot of the teammates kit in plugin-kit", () => {
    const skill = readFileSync(join(WORKER_DIR, "skills", "plugin-kit", "SKILL.md"), "utf8");
    const slots = Object.values(teammates.slots);
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) expect(skill, slot).toContain(`\`${slot}\``);
  });

  // A model copies the shape it is shown: a WORKER.md whose `tools:` isn't a list fails the start after Apply.
  it("shows plugin-workers' WORKER.md with its tools as a list, as the start reads a worker", () => {
    const skill = skillText("plugin-workers");
    const example = /```markdown\n([\s\S]*?)```/.exec(skill)?.[1];
    expect(example, "plugin-workers shows a WORKER.md").toBeDefined();
    // A list in either YAML form: `tools: [a, b]`, or `tools:` then `- a` lines.
    const tools = /^tools:(.*)$/m.exec(example!);
    expect(tools, "the example declares tools").not.toBeNull();
    const listed = /^\s*\[.*\]\s*$/.test(tools![1]!) || (tools![1]!.trim() === "" && /^tools:\n\s+- /m.test(example!));
    expect(listed, `tools:${tools![1]}`).toBe(true);
  });

  it("is where the team's lead routes a change to Teammates", () => {
    const leadId = "teammates.chief-of-staff";
    const lead = readFileSync(fileURLToPath(new URL(`../workforce/teams/teammates/workers/${leadId.split(".")[1]}/WORKER.md`, import.meta.url)), "utf8");
    expect(lead).toContain(`\`${PLUGIN_BUILDER_WORKER}\``);
  });

  it("is on unless the setting turns it off", () => {
    expect(resolveSettings({}, {}).pluginBuilder).toBe(true);
    expect(resolveSettings({ pluginBuilder: false }, {}).pluginBuilder).toBe(false);
    expect(teammates.configSchema.safeParse({ pluginBuilder: "no" }).success).toBe(false);
  });
});
