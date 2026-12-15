/**
 * End-to-end verification of the `examples/plugins/decision-log` Teammates plugin:
 * packs the plugin, installs it via `addPlugin`, loads it through `pluginKits`
 * into a real `openTeammates` host, and verifies the Archivist worker, its
 * tools, the shared user-scoped ledger, and all five custom UI slot fills.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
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
import { openTeammates } from "../host.mts";

const PLUGIN_DIR = resolve(import.meta.dirname, "../../../examples/plugins/decision-log");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Scripted GeneratorModel that records Archivist tool names/prompts and runs scripted steps in order. */
function scriptedModel(steps: readonly GeneratorModelResult[], seenTools: string[][], seenPrompts: string[]): ModelResolver {
  let turn = 0;
  const runStep: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const toolNames = (options.tools ?? []).map((t) => t.name).sort();
    // Only Archivist's own answer turns carry tools; memory/utility helper calls get a quiet stop.
    if (toolNames.length === 0) {
      return { text: "{}", finishReason: "stop" };
    }
    seenTools.push(toolNames);
    const promptText = options.messages
      .map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
      .join("\n");
    seenPrompts.push(promptText);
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

describe("examples/plugins/decision-log plugin inside Teammates", () => {
  it("packs, installs, registers Archivist + tools + live flow + all custom UI slots", async () => {
    const root = mkdtempSync(join(tmpdir(), "teammates-decision-log-"));
    const prevHome = process.env.HOME;
    const fakeHome = join(root, "home");
    process.env.HOME = fakeHome;
    cleanups.push(() => {
      process.env.HOME = prevHome;
      rmSync(root, { recursive: true, force: true });
    });

    const repo = join(root, "repo");
    execFileSync("git", ["init", "-q", repo]);
    await grantTrust(repo, []);

    // 1. Pack & install through the real plugin pipeline from a temp copy so the test never mutates the repo tree.
    const pluginCopy = join(root, "decision-log");
    cpSync(PLUGIN_DIR, pluginCopy, { recursive: true, filter: (src) => !src.endsWith(".fsd-plugin") });
    const packed = await packPlugin(pluginCopy, join(root, "out"));
    const added = await addPlugin(packed.file, {
      workingRoot: repo,
      scope: "folder",
      principals: "single",
      allow: () => true,
    });
    expect(added).toMatchObject({ added: true, name: "decision-log" });

    const folderScope = join(repo, ".flow-state");
    const folders: FolderSources = {
      scopes: [{ path: folderScope, scope: "folder" }],
      trusted: (path) => path === folderScope,
      enables: readEnables,
      plugin: checkPlugin,
    };

    const loaded = await pluginKits(folders);
    expect(loaded.map((k) => k.name)).toEqual(["decision-log"]);
    const pluginKit = loaded[0]!.kit({ idPrefix: "ADR", defaultAuthor: "Jake" }) as KitInstance;

    const seenTools: string[][] = [];
    const seenPrompts: string[] = [];
    const resolver = scriptedModel(
      [
        // Turn 1, step 1: Archivist calls recordDecision.
        {
          finishReason: "tool-calls",
          toolCalls: [
            {
              toolCallId: "tc-1",
              toolName: "recordDecision",
              args: {
                title: "Use SQLite for local Teammates storage",
                status: "proposed",
                context: "Need zero-daemon local durability.",
                decision: "Store state and schedules in local SQLite files.",
                alternatives: ["Postgres — needs a daemon"],
                consequences: "Single-machine writes only.",
                tags: ["Architecture", "storage"],
              },
            },
          ],
        },
        // Turn 1, step 2: Archivist replies to the user.
        { text: "Logged ADR-001 as proposed.", finishReason: "stop" },
        // Turn 2, step 1: Archivist lists decisions after a UI-side mutation.
        {
          finishReason: "tool-calls",
          toolCalls: [
            {
              toolCallId: "tc-2",
              toolName: "listDecisions",
              args: { status: "accepted" },
            },
          ],
        },
        { text: "ADR-001 is now accepted.", finishReason: "stop" },
      ],
      seenTools,
      seenPrompts,
    );

    const flowState = await openTeammates({
      store: join(root, "teammates.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      workdir: repo,
      runsRoot: join(root, "runs"),
      scriptedHarnessStepMs: 50,
      modelResolver: resolver,
      folders,
      kits: [pluginKit],
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

    const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
    const client = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
    const workforce = createWorkforceClient(client);

    // 2. Worker joined the roster with expected metadata.
    const roster = await workforce.roster();
    const archivist = roster.find((w) => w.id === "archivist");
    expect(archivist).toMatchObject({
      id: "archivist",
      name: "Archivist",
      settings: { icon: "tally", color: "iris" },
    });

    // 3. All five custom UI slots built cleanly with zero errors and serve JS + CSS.
    type ListedFill = { key: string; title?: string; fields?: Record<string, unknown>; url?: string; css?: string; error?: string };
    const fillsView = viewRef("app-ui", "fills");
    const tabs = (await client.view(fillsView, { slot: "teammates.tabs" } as never)).value as ListedFill[];
    const tabItems = (await client.view(fillsView, { slot: "teammates.tabItems" } as never)).value as ListedFill[];
    const sheets = (await client.view(fillsView, { slot: "teammates.sheets" } as never)).value as ListedFill[];

    const decisionsTab = tabs.find((f) => f.key === "decisions");
    expect(decisionsTab).toMatchObject({ key: "decisions", title: "Decisions", fields: { order: 15 } });
    expect(decisionsTab?.error).toBeUndefined();
    expect(decisionsTab?.url).toBeTruthy();
    expect(decisionsTab?.css).toBeTruthy();

    expect(tabItems.map((f) => ({ key: f.key, opens: f.fields?.opens, err: f.error }))).toEqual([
      { key: "decisions/ledger", opens: "decision-log/ledger", err: undefined },
      { key: "decisions/proposed", opens: "decision-log/proposed", err: undefined },
    ]);
    expect(sheets.map((f) => ({ key: f.key, title: f.title, err: f.error }))).toEqual([
      { key: "decision-log/ledger", title: "Decision Log", err: undefined },
      { key: "decision-log/proposed", title: "Proposed Decisions", err: undefined },
    ]);

    // Verify built browser bundle & CSS actually serve and only reference allowed host libraries.
    for (const fill of [decisionsTab!, ...tabItems, ...sheets]) {
      const jsRes = await loopback(`${fill.url!}&userId=alice`);
      expect(jsRes.status).toBe(200);
      const jsText = await jsRes.text();
      expect(jsText).not.toContain('"@flow-state-dev/core"');
      expect(jsText).not.toContain('"@flow-state-dev/ui"');
      const cssRes = await loopback(`${fill.css!}&userId=alice`);
      expect(cssRes.status).toBe(200);
      expect(await cssRes.text()).toContain(".dl-sheet");
    }

    // 4. Archivist turn invokes recordDecision tool -> immediately visible in decision-log.list view.
    const session = await workforce.ensureWorkerSession({ worker: "archivist" });
    const archivistFlow = client.flow(session.flowId ?? session.flowKind);
    const { requestId: turn1Id } = await workforce.send(session.id, "Log our SQLite decision");
    const turn1Result = await archivistFlow.request(turn1Id).result();
    expect(turn1Result.error, JSON.stringify({ turn1Result, seenCount: seenTools.length, firstTools: seenTools[0] })).toBeUndefined();
    expect(turn1Result.status).toBe("completed");

    // Archivist got both repo inspection tools and our 3 decision-log tools.
    expect(seenTools[0]).toEqual(
      expect.arrayContaining([
        "globProjectSource",
        "readProjectSource",
        "grepProjectSource",
        "recordDecision",
        "updateDecision",
        "listDecisions",
      ]),
    );

    type DecisionLogView = { prefix: string; defaultAuthor: string; counts: Record<string, number>; decisions: Array<Record<string, unknown>> };
    const listView = viewRef("decision-log", "list");
    const afterTool = (await client.view(listView, {} as never)).value as DecisionLogView;
    expect(afterTool.prefix).toBe("ADR");
    expect(afterTool.defaultAuthor).toBe("Jake");
    expect(afterTool.counts).toEqual({ total: 1, proposed: 1, accepted: 0, superseded: 0, rejected: 0 });
    expect(afterTool.decisions[0]).toMatchObject({
      id: "ADR-001",
      title: "Use SQLite for local Teammates storage",
      status: "proposed",
      decidedBy: "Jake",
      tags: ["architecture", "storage"],
    });

    // 5. Custom UI sheet actions mutate the exact same shared ledger (accept, supersede, remove).
    const dlFlow = client.flow("decision-log");
    const acceptRes = await (await dlFlow.send("update", { id: "ADR-001", status: "accepted" }, { sessionId: "ui-1" })).result();
    expect(acceptRes.status).toBe("completed");

    // Archivist's next turn sees ADR-001 as accepted in its `brief` capability context!
    const { requestId: turn2Id } = await workforce.send(session.id, "What is accepted?");
    expect((await archivistFlow.request(turn2Id).result()).status).toBe("completed");
    expect(seenPrompts.some((p) => p.includes("ADR-001: Use SQLite for local Teammates storage"))).toBe(true);

    // Recording a superseding decision automatically marks ADR-001 superseded and links both.
    const supersedeRes = await (
      await dlFlow.send(
        "record",
        {
          title: "Add Postgres option for multi-user servers",
          status: "accepted",
          decision: "Keep SQLite for local desktop and use Postgres for multi-user servers.",
          supersedesId: "ADR-001",
        },
        { sessionId: "ui-2" },
      )
    ).result();
    expect(supersedeRes.status).toBe("completed");

    const afterSupersede = (await client.view(listView, {} as never)).value as DecisionLogView;
    expect(afterSupersede.counts).toEqual({ total: 2, proposed: 0, accepted: 1, superseded: 1, rejected: 0 });
    expect(afterSupersede.decisions.find((d) => d.id === "ADR-001")).toMatchObject({
      status: "superseded",
      supersededById: "ADR-002",
    });

    const removeRes = await (await dlFlow.send("remove", { id: "ADR-001" }, { sessionId: "ui-3" })).result();
    expect(removeRes.status).toBe("completed");
    expect(((await client.view(listView, {} as never)).value as DecisionLogView).counts.total).toBe(1);
  });
});
