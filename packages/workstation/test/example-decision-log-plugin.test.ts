/**
 * Canonical end-to-end test suite for the `examples/plugins/decision-log`
 * Workstation plugin (server half; UI slot DOM tests live in
 * `example-decision-log-ui.test.tsx`).
 *
 * Covers:
 * - Pack & committed bundle/manifest freshness (catches kit edits not re-packed)
 * - Config validation (defaults, invalid prefix, strict unknown-key refusal)
 * - Real Workstation host startup via `packPlugin` -> `addPlugin` -> `pluginKits` -> `openWorkstation`
 * - Archivist worker registration, tools (`recordDecision`, `updateDecision`, `listDecisions`),
 *   `brief` context preset, tag normalization/caps, superseding links, and missing-ID handling
 * - Least-privilege fencing (built-in workers do not receive plugin tools or brief context)
 * - Multi-user tenant isolation (`scope: "user"` keeps Alice's and Bob's ledgers strictly separate)
 * - All three custom UI fills built by `buildUiFills` and served over HTTP with valid JS + CSS
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables } from "@flow-state-dev/app/host";
import { createClient, viewRef } from "@flow-state-dev/client";
import type { KitInstance } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openWorkstation } from "../host.mts";

const PLUGIN_DIR = resolve(import.meta.dirname, "../../../examples/plugins/decision-log");

/** Strip esbuild's `// <path>/kit/...` banner comments so bundle comparisons ignore temp-dir prefixes. */
const stripBundlePathComments = (source: string) => source.replace(/^\/\/ .*\/kit\/[^\n]+$/gm, "// <kit-file>");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function makeSandbox(): { root: string; repo: string; folderScope: string; pluginCopy: string } {
  // The real path: where `tmpdir()` is a link (macOS), a bundler reading a file through it spells it another way than the committed build does.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workstation-decision-log-")));
  const prevHome = process.env.HOME;
  process.env.HOME = join(root, "home");
  cleanups.push(() => {
    process.env.HOME = prevHome;
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const pluginCopy = join(root, "decision-log");
  cpSync(PLUGIN_DIR, pluginCopy, { recursive: true, filter: (src) => !src.endsWith(".fsd-plugin") });
  return { root, repo, folderScope: join(repo, ".flow-state"), pluginCopy };
}

type ObservedCall = {
  readonly tools: readonly string[];
  readonly prompt: string;
};

/** Scripted GeneratorModel that records tool lists/prompts and replays scripted steps in order. */
function scriptedModel(steps: readonly GeneratorModelResult[], observed: ObservedCall[]): ModelResolver {
  let turn = 0;
  const runStep: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const toolNames = (options.tools ?? []).map((t) => t.name).sort();
    // Memory/utility helper calls carry no tools; keep them out of the worker turn script.
    if (toolNames.length === 0) {
      return { text: "{}", finishReason: "stop" };
    }
    const prompt = options.messages
      .map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
      .join("\n");
    observed.push({ tools: toolNames, prompt });
    const next = steps[turn] ?? { text: "Done.", finishReason: "stop" };
    turn += 1;
    return next;
  };
  const model: GeneratorModel = {
    modelId: "scripted/decision-log-test",
    generate: runStep,
    generateStep: runStep,
  };
  return Object.assign(() => model, { resolveId: (id: string) => id });
}

type ListedFill = {
  key: string;
  title?: string;
  fields?: Record<string, unknown>;
  url?: string;
  css?: string;
  error?: string;
};

type DecisionLogView = {
  prefix: string;
  defaultAuthor: string;
  counts: { total: number; proposed: number; accepted: number; superseded: number; rejected: number };
  decisions: Array<{
    id: string;
    title: string;
    status: string;
    context: string;
    decision: string;
    alternatives: string[];
    consequences: string;
    tags: string[];
    decidedBy: string;
    supersedesId: string | null;
    supersededById: string | null;
  }>;
};

describe("examples/plugins/decision-log: pack freshness & config schema", () => {
  it("keeps committed package.json flowState.config schema and kit/bundle.mjs in sync with kit/index.ts", async () => {
    const box = makeSandbox();
    const committedManifest = JSON.parse(readFileSync(join(PLUGIN_DIR, "package.json"), "utf8")) as Record<string, unknown>;
    const committedBundle = readFileSync(join(PLUGIN_DIR, "kit/bundle.mjs"), "utf8");

    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    const rebuiltManifest = JSON.parse(readFileSync(join(box.pluginCopy, "package.json"), "utf8")) as Record<string, unknown>;
    const rebuiltBundle = readFileSync(join(box.pluginCopy, "kit/bundle.mjs"), "utf8");

    expect(committedManifest).toEqual(rebuiltManifest);
    expect(stripBundlePathComments(committedBundle)).toBe(stripBundlePathComments(rebuiltBundle));

    const entries = execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n").sort();
    expect(entries).toEqual([
      "README.md",
      "icon.svg",
      "kit/bundle.mjs",
      "kit/flow.ts",
      "kit/index.ts",
      "kit/mixin.ts",
      "kit/schema.ts",
      "kit/store.ts",
      "package.json",
      "ui/api.ts",
      "ui/decision-card.tsx",
      "ui/decision-log.css",
      "ui/decision-sheet.tsx",
      "ui/decisions-tab.tsx",
      "ui/ledger-sheet.tsx",
      "workforce/org/workers/archivist/WORKER.md",
    ]);
  });

  it("refuses a tampered bundle whose hash no longer matches the enabled tree", async () => {
    const box = makeSandbox();
    await grantTrust(box.repo, []);
    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    await addPlugin(packed.file, { workingRoot: box.repo, scope: "folder", principals: "single", allow: () => true });

    const folders: FolderSources = {
      scopes: [{ path: box.folderScope, scope: "folder" }],
      trusted: (p) => p === box.folderScope,
      enables: readEnables,
      plugin: checkPlugin,
    };
    expect((await pluginKits(folders)).map((k) => k.name)).toEqual(["decision-log"]);

    // Mutate the installed bundle after enabling: gate must refuse to load it.
    writeFileSync(join(box.folderScope, "plugins/decision-log/kit/bundle.mjs"), "throw new Error('tampered');\n");
    expect(await pluginKits(folders)).toEqual([]);
  });

  it("validates plugin config strictly through the packed bundle's defineKit factory", async () => {
    const box = makeSandbox();
    await grantTrust(box.repo, []);
    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    await addPlugin(packed.file, { workingRoot: box.repo, scope: "folder", principals: "single", allow: () => true });

    const folders: FolderSources = {
      scopes: [{ path: box.folderScope, scope: "folder" }],
      trusted: (p) => p === box.folderScope,
      enables: readEnables,
      plugin: checkPlugin,
    };
    const [loaded] = await pluginKits(folders);
    const kit = loaded!.kit;

    expect(() => kit({})).not.toThrow();
    expect(() => kit({ idPrefix: "ADR", defaultAuthor: "Jake" })).not.toThrow();
    expect(() => kit({ idPrefix: "adr" })).toThrow(/uppercase/i);
    expect(() => kit({ idPrefix: "A" })).toThrow(/uppercase/i);
    expect(() => kit({ unknownKey: true })).toThrow(/unrecognized/i);
  });
});

describe("examples/plugins/decision-log: end-to-end inside Workstation host", () => {
  it("runs Archivist tools, brief context, superseding, fencing, and all three custom UI fills", async () => {
    const box = makeSandbox();
    await grantTrust(box.repo, []);

    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    const added = await addPlugin(packed.file, {
      workingRoot: box.repo,
      scope: "folder",
      principals: "single",
      allow: () => true,
    });
    expect(added).toMatchObject({ added: true, name: "decision-log" });

    const folders: FolderSources = {
      scopes: [{ path: box.folderScope, scope: "folder" }],
      trusted: (path) => path === box.folderScope,
      enables: readEnables,
      plugin: checkPlugin,
    };

    const loaded = await pluginKits(folders);
    expect(loaded.map((k) => k.name)).toEqual(["decision-log"]);
    const pluginKit = loaded[0]!.kit({ idPrefix: "ADR", defaultAuthor: "Jake" }) as KitInstance;

    const observed: ObservedCall[] = [];
    const resolver = scriptedModel(
      [
        // Turn 1 (Archivist): recordDecision with >8 mixed-case/duplicate tags to prove normalization + cap.
        {
          finishReason: "tool-calls",
          toolCalls: [
            {
              toolCallId: "tc-record",
              toolName: "recordDecision",
              args: {
                title: "Use SQLite for local Workstation storage",
                status: "proposed",
                context: "Need zero-daemon local durability.",
                decision: "Store state and schedules in local SQLite files.",
                alternatives: ["Postgres — needs a daemon", "  "],
                consequences: "Single-machine writes only.",
                tags: ["Architecture", "storage", "STORAGE", "local first", "t4", "t5", "t6", "t7", "t8", "t9-dropped"],
              },
            },
          ],
        },
        { text: "Logged ADR-001 as proposed.", finishReason: "stop" },

        // Turn 2 (Archivist): updateDecision on ADR-001 + missing ADR-999 + filtered listDecisions.
        {
          finishReason: "tool-calls",
          toolCalls: [
            {
              toolCallId: "tc-update-ok",
              toolName: "updateDecision",
              args: {
                id: "adr-001",
                consequences: "Single-machine writes only; easy backup via single file.",
                tags: ["architecture", "storage"],
              },
            },
            {
              toolCallId: "tc-update-missing",
              toolName: "updateDecision",
              args: { id: "ADR-999", status: "accepted" },
            },
            {
              toolCallId: "tc-list-filtered",
              toolName: "listDecisions",
              args: { status: "proposed", tag: "storage", query: "daemon" },
            },
          ],
        },
        { text: "Updated ADR-001 and confirmed ADR-999 does not exist.", finishReason: "stop" },

        // Turn 3 (Archivist): verifies `brief` context sees UI-side acceptance of ADR-001.
        { text: "ADR-001 is accepted.", finishReason: "stop" },

        // Turn 4 (built-in Writer): verifies built-in workers are fenced from plugin tools & brief context.
        { text: "Writer reply.", finishReason: "stop" },
      ],
      observed,
    );

    const flowState = await openWorkstation({
      store: join(box.root, "workstation.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      workdir: box.repo,
      runsRoot: join(box.root, "runs"),
      scriptedHarnessStepMs: 50,
      modelResolver: resolver,
      folders,
      kits: [pluginKit],
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

    const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
    const client = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
    const workforce = createWorkforceClient(client);

    // 1. Worker joined the roster with expected metadata.
    const roster = await workforce.roster();
    const archivist = roster.find((w) => w.id === "archivist");
    expect(archivist).toMatchObject({
      id: "archivist",
      name: "Archivist",
      settings: { icon: "tally", color: "iris" },
    });

    // 2. All three custom UI fills built cleanly and serve valid JS + CSS without forbidden host imports.
    //    The log is a tab of the right panel now, and no longer a section of the left sidebar.
    const fillsView = viewRef("app-ui", "fills");
    const panelTabs = (await client.view(fillsView, { slot: "workstation.panelTabs" } as never)).value as ListedFill[];
    const sections = (await client.view(fillsView, { slot: "workstation.sections" } as never)).value as ListedFill[];
    const sectionItems = (await client.view(fillsView, { slot: "workstation.sectionItems" } as never)).value as ListedFill[];
    const sheets = (await client.view(fillsView, { slot: "workstation.sheets" } as never)).value as ListedFill[];

    expect(panelTabs.map((f) => ({ key: f.key, title: f.title, err: f.error }))).toEqual([{ key: "decisions", title: "Decisions", err: undefined }]);
    expect(sections.map((f) => f.key)).not.toContain("decisions");
    expect(sectionItems).toEqual([]);
    expect(sheets.map((f) => ({ key: f.key, title: f.title, err: f.error }))).toEqual([
      { key: "decision-log/ledger", title: "Decision Log", err: undefined },
      { key: "decision-log/decision", title: "Decision", err: undefined },
    ]);

    for (const fill of [...panelTabs, ...sheets]) {
      const jsRes = await loopback(`${fill.url!}&userId=alice`);
      expect(jsRes.status).toBe(200);
      const jsText = await jsRes.text();
      expect(jsText).not.toContain('"@flow-state-dev/core"');
      expect(jsText).not.toContain('"@flow-state-dev/ui"');
      const cssRes = await loopback(`${fill.css!}&userId=alice`);
      expect(cssRes.status).toBe(200);
      expect(await cssRes.text()).toContain(".dl-sheet");
    }

    // 3. Turn 1: Archivist gets repo + plugin tools and records ADR-001 with normalized/capped tags.
    const session = await workforce.ensureWorkerSession({ worker: "archivist" });
    const archivistFlow = client.flow(session.flowId ?? session.flowKind);
    const { requestId: turn1Id } = await workforce.send(session.id, "Log our SQLite decision");
    expect((await archivistFlow.request(turn1Id).result()).status).toBe("completed");

    expect(observed[0]?.tools).toEqual(
      expect.arrayContaining([
        "globProjectSource",
        "readProjectSource",
        "grepProjectSource",
        "recordDecision",
        "updateDecision",
        "listDecisions",
      ]),
    );

    const listView = viewRef("decision-log", "list");
    const afterRecord = (await client.view(listView, {} as never)).value as DecisionLogView;
    expect(afterRecord.prefix).toBe("ADR");
    expect(afterRecord.defaultAuthor).toBe("Jake");
    expect(afterRecord.counts).toEqual({ total: 1, proposed: 1, accepted: 0, superseded: 0, rejected: 0 });
    expect(afterRecord.decisions[0]).toMatchObject({
      id: "ADR-001",
      status: "proposed",
      decidedBy: "Jake",
      alternatives: ["Postgres — needs a daemon"],
      tags: ["architecture", "storage", "local-first", "t4", "t5", "t6", "t7", "t8"],
    });

    // 4. Turn 2: updateDecision (found + not found) and listDecisions (status + tag + query filters).
    const { requestId: turn2Id } = await workforce.send(session.id, "Update ADR-001 and search");
    expect((await archivistFlow.request(turn2Id).result()).status).toBe("completed");

    // Step 2 of turn 2 received the tool outputs in its prompt.
    const turn2ToolReplyPrompt = observed[3]!.prompt;
    expect(turn2ToolReplyPrompt).toContain('"found":false');
    expect(turn2ToolReplyPrompt).toContain("easy backup via single file");

    const afterToolUpdate = (await client.view(listView, {} as never)).value as DecisionLogView;
    expect(afterToolUpdate.decisions[0]?.tags).toEqual(["architecture", "storage"]);
    expect(afterToolUpdate.decisions[0]?.consequences).toContain("easy backup via single file");

    // 5. UI action accepts ADR-001 -> Archivist's next turn sees it under accepted in `brief` context.
    const dlFlow = client.flow("decision-log");
    const acceptRes = await (await dlFlow.send("update", { id: "ADR-001", status: "accepted" }, { sessionId: "ui-1" })).result();
    expect(acceptRes.status).toBe("completed");

    const { requestId: turn3Id } = await workforce.send(session.id, "What is accepted?");
    expect((await archivistFlow.request(turn3Id).result()).status).toBe("completed");
    const turn3Prompt = observed[4]!.prompt;
    expect(turn3Prompt).toContain("Recent accepted decisions:");
    expect(turn3Prompt).toContain("ADR-001: Use SQLite for local Workstation storage [architecture, storage]");

    // 6. Built-in Writer worker is fenced: no decision-log tools and no brief context leaked.
    const writerSession = await workforce.ensureWorkerSession({ worker: "teammates.writer" });
    const writerFlow = client.flow(writerSession.flowId ?? writerSession.flowKind);
    const { requestId: writerTurnId } = await workforce.send(writerSession.id, "Draft a note");
    expect((await writerFlow.request(writerTurnId).result()).status).toBe("completed");
    const writerCall = observed[5]!;
    expect(writerCall.tools).not.toContain("recordDecision");
    expect(writerCall.tools).not.toContain("updateDecision");
    expect(writerCall.tools).not.toContain("listDecisions");
    expect(writerCall.prompt).not.toContain("ADR-001: Use SQLite for local Workstation storage");

    // 7. Superseding (case-insensitive ID + non-existent supersedesId) and remove (existing + missing).
    const supersedeRes = await (
      await dlFlow.send(
        "record",
        {
          title: "Add Postgres option for multi-user servers",
          status: "accepted",
          decision: "Keep SQLite for local desktop and use Postgres for multi-user servers.",
          supersedesId: "adr-001",
        },
        { sessionId: "ui-2" },
      )
    ).result();
    expect(supersedeRes.status).toBe("completed");
    expect(supersedeRes.output).toMatchObject({ supersededId: "ADR-001" });

    const orphanSupersedeRes = await (
      await dlFlow.send(
        "record",
        {
          title: "Document external ADR reference",
          status: "proposed",
          decision: "Keep external reference string even if not in local log.",
          supersedesId: "EXT-404",
        },
        { sessionId: "ui-3" },
      )
    ).result();
    expect(orphanSupersedeRes.status).toBe("completed");
    expect(orphanSupersedeRes.output).toMatchObject({ supersededId: null });

    const afterSupersede = (await client.view(listView, {} as never)).value as DecisionLogView;
    expect(afterSupersede.counts).toEqual({ total: 3, proposed: 1, accepted: 1, superseded: 1, rejected: 0 });
    expect(afterSupersede.decisions.find((d) => d.id === "ADR-001")).toMatchObject({
      status: "superseded",
      supersededById: "ADR-002",
    });
    expect(afterSupersede.decisions.find((d) => d.id === "ADR-002")).toMatchObject({
      supersedesId: "ADR-001",
    });

    const removeOk = await (await dlFlow.send("remove", { id: "adr-001" }, { sessionId: "ui-4" })).result();
    expect(removeOk.output).toEqual({ removed: true });
    const removeMissing = await (await dlFlow.send("remove", { id: "ADR-999" }, { sessionId: "ui-5" })).result();
    expect(removeMissing.output).toEqual({ removed: false });
    expect(((await client.view(listView, {} as never)).value as DecisionLogView).counts.total).toBe(2);
  });

  it("isolates decision ledgers per user (multi-tenant user scope)", async () => {
    const box = makeSandbox();
    await grantTrust(box.repo, []);

    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    await addPlugin(packed.file, { workingRoot: box.repo, scope: "folder", principals: "single", allow: () => true });

    const folders: FolderSources = {
      scopes: [{ path: box.folderScope, scope: "folder" }],
      trusted: (path) => path === box.folderScope,
      enables: readEnables,
      plugin: checkPlugin,
    };
    const [loaded] = await pluginKits(folders);
    const pluginKit = loaded!.kit({}) as KitInstance;

    const observed: ObservedCall[] = [];
    const flowState = await openWorkstation({
      store: join(box.root, "workstation.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      user: (context) => context.request?.headers.get("x-test-user") ?? "alice",
      workdir: box.repo,
      runsRoot: join(box.root, "runs"),
      scriptedHarnessStepMs: 50,
      modelResolver: scriptedModel([{ text: "No decisions.", finishReason: "stop" }], observed),
      folders,
      kits: [pluginKit],
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

    const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
    const asUser = (userId: string) =>
      createClient({
        userId,
        baseUrl: "",
        fetcher: (input, init) => {
          const headers = new Headers(init?.headers);
          headers.set("x-test-user", userId);
          return loopback(input, { ...init, headers });
        },
      });

    const alice = asUser("alice");
    const bob = asUser("bob");
    const listView = viewRef("decision-log", "list");

    // Alice records a decision using the default prefix ("DEC") and default author ("Team").
    const res = await (
      await alice.flow("decision-log").send(
        "record",
        { title: "Alice private roadmap call", status: "accepted", decision: "Ship v2 in Q3." },
        { sessionId: "alice-ui-1" },
      )
    ).result();
    expect(res.status).toBe("completed");
    expect(res.output).toMatchObject({ decision: { id: "DEC-001", decidedBy: "Team" } });

    // Alice sees DEC-001; Bob's view and Bob's Archivist turn see an empty log.
    expect(((await alice.view(listView, {} as never)).value as DecisionLogView).counts.total).toBe(1);
    expect(((await bob.view(listView, {} as never)).value as DecisionLogView).counts.total).toBe(0);

    const bobWorkforce = createWorkforceClient(bob);
    const bobSession = await bobWorkforce.ensureWorkerSession({ worker: "archivist" });
    const bobArchivist = bob.flow(bobSession.flowId ?? bobSession.flowKind);
    const { requestId } = await bobWorkforce.send(bobSession.id, "What decisions exist?");
    expect((await bobArchivist.request(requestId).result()).status).toBe("completed");
    expect(observed[0]!.prompt).toContain("Decision Log: empty");
    expect(observed[0]!.prompt).not.toContain("Alice private roadmap call");
  });
});
