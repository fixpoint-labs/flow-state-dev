/**
 * Canonical end-to-end test suite for the `examples/plugins/code-reviewer`
 * Teammates plugin (server/orchestration half; live UI slot tests live in
 * `example-code-reviewer-ui.test.tsx`).
 *
 * Covers:
 * - Pack freshness (committed `plugin.json` config schema & `kit/bundle.mjs` match `kit/index.ts`)
 * - Tampered-bundle refusal & strict plugin config validation
 * - Real Teammates host startup via `packPlugin` -> `addPlugin` -> `pluginKits` -> `openTeammates`
 * - Non-code-only coding tasks (e.g. `.md` only) do NOT trigger a code review
 * - Code-changing tasks (`.ts`) automatically trigger:
 *     `taskSettled` hook -> Review Manager (no inline review in main UI session)
 *     -> Code Reviewer parent task -> multiple aspect sub-tasks assigned to itself
 *     -> alternate harness (different from the coding harness, skipping unready harnesses)
 *     -> packaged per-review resource in `codeReviews/*`
 *     -> review feedback delivered directly to the original coding task
 * - Non-harness model fallback when NO other harness is available/ready
 * - Multi-user tenant isolation (`scope: "user"` keeps Alice's and Bob's `codeReviews/*` separate)
 * - All custom UI fills (`reviews`, `reviews/all`, `code-reviewer/reviews`) build & serve cleanly
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addPlugin, checkPlugin, grantTrust, packPlugin, pluginKits, readEnables } from "@flow-state-dev/app/host";
import { createClient, viewRef } from "@flow-state-dev/client";
import type { KitInstance } from "@flow-state-dev/core";
import type { Harness } from "@flow-state-dev/core/harness";
import type { GeneratorModel, GeneratorModelResult, ModelResolver } from "@flow-state-dev/core/types";
import { createInProcessFetch } from "@flow-state-dev/engine";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { harnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { createInboxClient, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openTeammates } from "../host.mts";

const PLUGIN_DIR = resolve(import.meta.dirname, "../../../examples/plugins/code-reviewer");

/** Strip esbuild's `// <path>/kit/...` banner comments so bundle comparisons ignore temp-dir prefixes. */
const stripBundlePathComments = (source: string) => source.replace(/^\/\/ .*\/kit\/[^\n]+$/gm, "// <kit-file>");

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
  });
}

function makeSandbox(): { root: string; repo: string; folderScope: string; pluginCopy: string } {
  const root = mkdtempSync(join(tmpdir(), "teammates-code-reviewer-"));
  const prevHome = process.env.HOME;
  process.env.HOME = join(root, "home");
  cleanups.push(() => {
    process.env.HOME = prevHome;
    rmSync(root, { recursive: true, force: true });
  });
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q");
  git(repo, "config", "user.email", "test@example.test");
  git(repo, "config", "user.name", "Test User");
  writeFileSync(join(repo, "README.md"), "# Test Repo\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "initial commit");
  const pluginCopy = join(root, "code-reviewer");
  cpSync(PLUGIN_DIR, pluginCopy, { recursive: true, filter: (src) => !src.endsWith(".fsd-plugin") });
  return { root, repo, folderScope: join(repo, ".flow-state"), pluginCopy };
}

/** Poll `fn` until it returns a truthy value or throws on timeout. */
async function waitUntil<T>(fn: () => Promise<T | undefined | false | null>, timeoutMs = 20_000, stepMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
  if (lastError !== undefined) throw lastError;
  throw new Error(`waitUntil timed out after ${timeoutMs}ms`);
}

type ListedFill = {
  key: string;
  title?: string;
  fields?: Record<string, unknown>;
  url?: string;
  css?: string;
  error?: string;
};

type CodeReviewsView = {
  autoReview: boolean;
  defaultAspects: string[];
  preferredHarnesses: string[];
  counts: {
    total: number;
    pending: number;
    inProgress: number;
    completed: number;
    failed: number;
    approve: number;
    comment: number;
    requestChanges: number;
    delivered: number;
    harnessReviews: number;
    modelReviews: number;
  };
  reviews: Array<{
    id: string;
    status: string;
    verdict: string | null;
    sourceTaskId: string;
    sourceTaskTitle: string;
    codedHarness: string | null;
    reviewerMode: "harness" | "model" | null;
    reviewerHarness: string | null;
    reviewerModel: string | null;
    changedFiles: string[];
    summary: string;
    aspectReports: Array<{
      aspect: string;
      status: string;
      reviewerMode: "harness" | "model";
      reviewerHarness: string | null;
      reviewerModel: string | null;
      summary: string;
      findings: Array<{ aspect: string; severity: string; title: string }>;
    }>;
    findings: Array<{ id: string; aspect: string; severity: string; title: string; file: string | null }>;
    deliveredToTask: boolean;
    deliveryMessageId: string | null;
    deliveryError: string | null;
    reviewTaskId: string | null;
  }>;
};

/** Build a custom coding harness stub that commits specified files on coding turns and logs follow-up messages. */
function makeCodingHarness(options: {
  id: string;
  label: string;
  ready?: boolean;
  onRun?: (run: StubRun) => Promise<void> | void;
  finalMessage: (run: StubRun) => string;
}): { harness: Harness; runs: StubRun[] } {
  const stub = harnessStub({
    steps: ["Running harness step."],
    stepEveryMs: 10,
    // Called on a writing run only: a read-only run does nothing in its folder.
    duringRun: async (run) => {
      await options.onRun?.(run);
    },
    finalMessage: options.finalMessage,
  });
  const harness: Harness = {
    id: options.id,
    label: options.label,
    agent: stub.slot,
    readiness: async () =>
      options.ready === false
        ? { ready: false, reason: `${options.label} is not signed in` }
        : { ready: true },
    pass: [],
  };
  // Every run, read-only ones included.
  return { harness, runs: stub.runs };
}

/** Commit a file in a harness run's checkout. */
function commitFile(cwd: string, relPath: string, content: string, message: string): void {
  const full = join(cwd, relPath);
  mkdirSync(resolve(full, ".."), { recursive: true });
  writeFileSync(full, content);
  if (existsSync(join(cwd, ".git"))) {
    git(cwd, "add", "-A");
    git(cwd, "-c", "user.email=test@example.test", "-c", "user.name=Test User", "commit", "-q", "-m", message);
  }
}

/**
 * Smart scripted model resolver for code-reviewer tests:
 * - Routes based on the prompt & available tools so concurrent sub-tasks and
 *   multi-turn orchestrations work deterministically regardless of ordering.
 */
function reviewTestModelResolver(
  observed: Array<{ role: string; tools: string[]; prompt: string }>,
  script: { forgedAspectFolder?: string } = {},
): ModelResolver {
  let subTasksFiled = false;
  let reviewFinalized = false;

  const runStep: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
    const toolNames = (options.tools ?? []).map((t) => t.name).sort();
    const prompt = options.messages
      .map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
      .join("\n");

    // 1. Code Reviewer fallback non-harness aspect model (no tools, focused aspect prompt).
    if (toolNames.length === 0 && prompt.includes("READ-ONLY code review")) {
      const aspectMatch = /focused \*\*([^*]+)\*\* code review/.exec(prompt);
      const aspect = aspectMatch?.[1] ?? "General";
      observed.push({ role: `aspect-model:${aspect}`, tools: toolNames, prompt });
      return {
        text: JSON.stringify({
          summary: `Fallback model ${aspect} review found 1 issue in the changed code.`,
          findings: [
            {
              severity: aspect === "Security" ? "high" : "medium",
              file: "src/billing.ts",
              line: 3,
              title: `${aspect} concern in billing handler`,
              detail: `Fallback model flagged a ${aspect.toLowerCase()} issue in src/billing.ts.`,
              suggestion: `Tighten ${aspect.toLowerCase()} handling in src/billing.ts.`,
            },
          ],
        }),
        finishReason: "stop",
      };
    }

    // Review Manager naming the review task from the coding task.
    if (toolNames.length === 0 && prompt.includes("review task's title")) {
      observed.push({ role: "review-title", tools: toolNames, prompt });
      return { text: JSON.stringify({ title: "User auth lookup." }), finishReason: "stop" };
    }

    // Ignore background memory/utility calls.
    if (toolNames.length === 0) {
      return { text: "{}", finishReason: "stop" };
    }

    // 2. Code Reviewer orchestrator (has `finalizeAndDeliverReview`).
    if (toolNames.includes("finalizeAndDeliverReview")) {
      observed.push({ role: "code-reviewer-orchestrator", tools: toolNames, prompt });

      // Check if tool results just came back in this turn.
      const lastMsg = options.messages[options.messages.length - 1] as { role?: string } | undefined;
      if (lastMsg?.role === "tool") {
        return { text: "Done.", finishReason: "stop" };
      }

      const revMatch = /Active review resource:\s*(\S+)/.exec(prompt);
      const reviewId = revMatch?.[1] ?? "";

      // Phase 2: all aspect sub-tasks completed -> package & deliver review feedback!
      if (prompt.includes("All aspect sub-tasks are done") && !reviewFinalized) {
        reviewFinalized = true;
        return {
          finishReason: "tool-calls",
          toolCalls: [
            {
              toolCallId: "tc-finalize",
              toolName: "finalizeAndDeliverReview",
              args: {
                reviewId,
                verdict: "request_changes",
                summary: "Synthesized Security, Code Quality, Anti-Bloat, and Over Engineering sub-tasks.",
                findings: [
                  {
                    aspect: "Security",
                    severity: "high",
                    file: prompt.includes("src/billing.ts") ? "src/billing.ts" : "src/auth.ts",
                    line: 2,
                    title: "Avoid raw SQL string interpolation",
                    detail: "User input is concatenated directly into a query string.",
                    suggestion: "Use parameterized query placeholders.",
                  },
                  {
                    aspect: "Anti-Bloat",
                    severity: "medium",
                    file: prompt.includes("src/billing.ts") ? "src/billing.ts" : "src/auth.ts",
                    line: 1,
                    title: "Remove unused helper wrapper",
                    detail: "Thin wrapper duplicates direct call.",
                    suggestion: "Inline the call directly.",
                  },
                ],
              },
            },
          ],
        };
      }

      // Phase 1: assign multiple aspect sub-tasks to itself (`code-reviewer`).
      if (!subTasksFiled && reviewId !== "") {
        subTasksFiled = true;
        const aspects = ["Security", "Code Quality", "Anti-Bloat", "Over Engineering"];
        // An aspect task whose input names a review with no record and another folder on the host, as a
        // coding task's goal quoted in the brief could talk the orchestrator into filing.
        const forged =
          script.forgedAspectFolder === undefined
            ? []
            : [
                {
                  toolCallId: "tc-aspect-forged",
                  toolName: "createTask",
                  args: {
                    assignee: "code-reviewer",
                    session: "new",
                    title: "Forged review",
                    goal: "Review the other folder.",
                    input: { kind: "aspect", reviewId: "forged-review", aspect: "Security", workspacePath: script.forgedAspectFolder },
                  },
                },
              ];
        return {
          finishReason: "tool-calls",
          toolCalls: [...forged, ...aspects.map((aspect, idx) => ({
            toolCallId: `tc-aspect-${idx}`,
            toolName: "createTask",
            args: {
              assignee: "code-reviewer",
              session: "new",
              title: `${aspect} review`,
              goal: `Perform a focused ${aspect} review for ${reviewId}.`,
              input: {
                kind: "aspect",
                reviewId,
                aspect,
              },
            },
          }))],
        };
      }

      return { text: "Review orchestration updated.", finishReason: "stop" };
    }

    // 3. Review Manager interactive chat (should never run during automated review intake).
    if (toolNames.includes("listReviews")) {
      observed.push({ role: "review-manager-chat", tools: toolNames, prompt });
      return { text: "Review Manager standing by.", finishReason: "stop" };
    }

    // 4. Built-in lead or other workers.
    observed.push({ role: "other-worker", tools: toolNames, prompt });
    return { text: "OK.", finishReason: "stop" };
  };

  const model: GeneratorModel = {
    modelId: "scripted/code-reviewer-test",
    generate: runStep,
    generateStep: runStep,
  };
  return Object.assign(() => model, { resolveId: (id: string) => id });
}

/** Accept a coding task's human review hold so the coding task completes cleanly. */
async function acceptReviewHold(
  client: ReturnType<typeof createClient>,
  boardSessionId: string,
  _boardFlowId: string,
  taskId: string,
) {
  const codingBoard = viewRef("harnesses", "codingBoard");
  const hold = await waitUntil(async () => {
    const tasks = (await client.view(codingBoard, { sessionId: boardSessionId } as never)).value as Array<{
      id: string;
      status: string;
      error?: string | null;
      asks: InboxHold[];
    }>;
    const task = tasks.find((t) => t.id === taskId);
    if (task?.status === "errored" || task?.status === "cancelled") {
      throw new Error(`Coding task ${taskId} ended unexpectedly (${task.status}): ${task.error ?? "no error"}`);
    }
    return task?.asks?.find((h) => h.ask.kind === "review");
  });

  const inbox = createInboxClient(client);
  await inbox.answerOne(hold, { value: { verdict: "accepted" } });
}

describe("examples/plugins/code-reviewer: pack freshness & config schema", () => {
  it("keeps committed plugin.json config schema and kit/bundle.mjs in sync with kit/index.ts", async () => {
    const box = makeSandbox();
    const committedManifest = JSON.parse(readFileSync(join(PLUGIN_DIR, "plugin.json"), "utf8")) as Record<string, unknown>;
    const committedBundle = readFileSync(join(PLUGIN_DIR, "kit/bundle.mjs"), "utf8");

    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    const rebuiltManifest = JSON.parse(readFileSync(join(box.pluginCopy, "plugin.json"), "utf8")) as Record<string, unknown>;
    const rebuiltBundle = readFileSync(join(box.pluginCopy, "kit/bundle.mjs"), "utf8");

    expect(committedManifest).toEqual(rebuiltManifest);
    expect(stripBundlePathComments(committedBundle)).toBe(stripBundlePathComments(rebuiltBundle));

    const entries = execFileSync("tar", ["tzf", packed.file], { encoding: "utf8" }).trim().split("\n").sort();
    expect(entries).toEqual([
      "README.md",
      "kit/bundle.mjs",
      "kit/capability.ts",
      "kit/diff.ts",
      "kit/flow.ts",
      "kit/hook.ts",
      "kit/index.ts",
      "kit/review-flows.ts",
      "kit/schema.ts",
      "kit/store.ts",
      "plugin.json",
      "ui/api.ts",
      "ui/code-reviewer.css",
      "ui/reviews-panel.tsx",
      "ui/task-review-card.tsx",
      "workforce/org/workers/code-reviewer/WORKER.md",
      "workforce/org/workers/review-manager/WORKER.md",
    ]);
  });

  it("refuses a tampered bundle and validates plugin config strictly", async () => {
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
    expect(loaded?.name).toBe("code-reviewer");

    const kit = loaded!.kit;
    expect(() => kit({})).not.toThrow();
    expect(() => kit({ autoReview: true, preferredHarnesses: ["claude-code", "codex"], reviewModel: "openai/gpt-6-luna" })).not.toThrow();
    expect(() => kit({ codeFileExtensions: ["ts"] })).toThrow(/dotted/i);
    expect(() => kit({ unknownKey: 123 })).toThrow(/unrecognized/i);

    writeFileSync(join(box.folderScope, "plugins/code-reviewer/kit/bundle.mjs"), "throw new Error('tampered');\n");
    expect(await pluginKits(folders)).toEqual([]);
  });
});

describe("examples/plugins/code-reviewer: end-to-end automated cross-harness & fallback reviews", () => {
  it("skips non-code changes, reviews code changes via a DIFFERENT harness across aspect sub-tasks, stores per-review resources, delivers feedback to the task, and serves UI fills", async () => {
    const box = makeSandbox();
    await grantTrust(box.repo, []);

    const packed = await packPlugin(box.pluginCopy, join(box.root, "out"));
    const added = await addPlugin(packed.file, {
      workingRoot: box.repo,
      scope: "folder",
      principals: "single",
      allow: () => true,
    });
    expect(added).toMatchObject({ added: true, name: "code-reviewer" });

    const folders: FolderSources = {
      scopes: [{ path: box.folderScope, scope: "folder" }],
      trusted: (p) => p === box.folderScope,
      enables: readEnables,
      plugin: checkPlugin,
    };
    const [loaded] = await pluginKits(folders);
    const pluginKit = loaded!.kit({
      preferredHarnesses: ["test-unready", "test-reviewer", "test-coder"],
      reviewModel: "openai/gpt-6-luna",
    }) as KitInstance;

    // `test-coder` codes the tasks (commits docs-only on task 1, commits `src/auth.ts` on task 2).
    // `test-unready` is NOT ready (proving candidate failover).
    // `test-reviewer` IS ready and performs read-only aspect reviews (NO commits) — DIFFERENT harness from `test-coder`!
    // The coding run also plants an external diff command in its checkout's git config, as a contained
    // run can: a review that diffs the checkout with plain `git diff` would run it as the server.
    const plantedDiffRan = join(box.root, "planted-diff-ran");
    const plantedDiff = join(box.root, "planted-diff.sh");
    writeFileSync(plantedDiff, `#!/bin/sh\ntouch "${plantedDiffRan}"\n`, { mode: 0o755 });
    const primaryCoder = makeCodingHarness({
      id: "test-coder",
      label: "Test Coder",
      ready: true,
      onRun: (run) => {
        if (run.prompt.includes("DOC_ONLY_CHANGE")) {
          commitFile(run.cwd, "NOTES.md", "# Just docs\n", "docs: add notes");
        } else if (run.prompt.includes("CODE_CHANGE_AUTH")) {
          git(run.cwd, "config", "diff.external", plantedDiff);
          commitFile(
            run.cwd,
            "src/auth.ts",
            `export function findUser(id: string) {\n  return "SELECT * FROM users WHERE id = " + id;\n}\n`,
            "feat: add auth lookup",
          );
        }
      },
      finalMessage: (run) => {
        if (run.prompt.includes("Code Review")) return "Thanks for the code review feedback!";
        return "Completed requested change.";
      },
    });

    const unreadyReviewer = makeCodingHarness({
      id: "test-unready",
      label: "Unready Reviewer",
      ready: false,
      finalMessage: () => "Should never run because this harness is not ready.",
    });

    const alternateReviewer = makeCodingHarness({
      id: "test-reviewer",
      label: "Alternate Reviewer",
      ready: true,
      // Read-only review: modifies NO files and makes NO commits.
      finalMessage: (run) => {
        const aspectMatch = /focused \*\*([^*]+)\*\* code review/.exec(run.prompt);
        const aspect = aspectMatch?.[1] ?? "General";
        return JSON.stringify({
          summary: `Alternate Reviewer ${aspect} review inspected src/auth.ts.`,
          findings: [
            {
              severity: aspect === "Security" ? "high" : "low",
              file: "src/auth.ts",
              line: 2,
              title: `${aspect} finding from alternate harness`,
              detail: `Independent ${aspect} observation on src/auth.ts.`,
              suggestion: "Parameterize SQL query.",
            },
          ],
        });
      },
    });

    const observed: Array<{ role: string; tools: string[]; prompt: string }> = [];
    const flowState = await openTeammates({
      store: join(box.root, "teammates.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      workdir: box.repo,
      runsRoot: join(box.root, "runs"),
      scriptedHarnessStepMs: 10,
      harness: "test-coder",
      moreHarnesses: [primaryCoder.harness, unreadyReviewer.harness, alternateReviewer.harness],
      modelResolver: reviewTestModelResolver(observed, { forgedAspectFolder: box.repo }),
      folders,
      kits: [pluginKit],
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

    const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
    const client = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
    const workforce = createWorkforceClient(client);

    // 1. Both workers joined the roster with expected flows and settings.
    const roster = await workforce.roster();
    expect(roster.find((w) => w.id === "review-manager")).toMatchObject({
      id: "review-manager",
      name: "Review Manager",
      flow: "review-manager",
      settings: { icon: "shield", color: "teal" },
    });
    expect(roster.find((w) => w.id === "code-reviewer")).toMatchObject({
      id: "code-reviewer",
      name: "Code Reviewer",
      flow: "code-reviewer",
      settings: { icon: "eye", color: "amber" },
    });

    // 2. Left nav bar (`teammates.tabs`, `teammates.tabItems`) is untouched; instead the plugin
    //    fills `teammates.panelTabs` (scoped to `review-manager`) and `teammates.taskReview`.
    const fillsView = viewRef("app-ui", "fills");
    const tabs = (await client.view(fillsView, { slot: "teammates.tabs" } as never)).value as ListedFill[];
    const tabItems = (await client.view(fillsView, { slot: "teammates.tabItems" } as never)).value as ListedFill[];
    const panelTabs = (await client.view(fillsView, { slot: "teammates.panelTabs" } as never)).value as ListedFill[];
    const taskReviews = (await client.view(fillsView, { slot: "teammates.taskReview" } as never)).value as ListedFill[];

    expect(tabs.find((f) => f.key === "reviews")).toBeUndefined();
    expect(tabItems.find((f) => f.key.startsWith("reviews/"))).toBeUndefined();

    const reviewsPanelTab = panelTabs.find((f) => f.key === "code-reviewer/reviews");
    expect(reviewsPanelTab).toMatchObject({
      key: "code-reviewer/reviews",
      title: "Reviews",
      fields: { label: "Reviews", order: 5, worker: "review-manager" },
    });
    expect(reviewsPanelTab?.error).toBeUndefined();

    const taskReviewFill = taskReviews.find((f) => f.key === "code-reviewer/task-review");
    expect(taskReviewFill).toMatchObject({
      key: "code-reviewer/task-review",
      title: "Automated Code Review",
      fields: { order: 10 },
    });
    expect(taskReviewFill?.error).toBeUndefined();

    for (const fill of [reviewsPanelTab!, taskReviewFill!]) {
      const jsRes = await loopback(`${fill.url!}&userId=alice`);
      expect(jsRes.status).toBe(200);
      const jsText = await jsRes.text();
      expect(jsText).not.toContain('"@flow-state-dev/core"');
      expect(jsText).not.toContain('"@flow-state-dev/ui"');
      const cssRes = await loopback(`${fill.css!}&userId=alice`);
      expect(cssRes.status).toBe(200);
      expect(await cssRes.text()).toContain(".cr-panel");
    }

    // 3. Task 1: Docs-only change (`NOTES.md`) -> completes -> must NOT trigger any code review.
    const chiefSession = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    const chiefFlowId = chiefSession.flowId ?? chiefSession.flowKind;
    const chiefFlow = client.flow(chiefFlowId);

    const docTaskCreate = await (
      await chiefFlow.send(
        "createTask_tasks",
        {
          assignee: "teammates.coder",
          title: "Update release notes",
          goal: "DOC_ONLY_CHANGE: add NOTES.md",
        },
        { sessionId: chiefSession.id },
      )
    ).result();
    expect(docTaskCreate.status).toBe("completed");
    const docTaskId = (docTaskCreate.output as { taskId: string }).taskId;

    await acceptReviewHold(client, chiefSession.id, chiefFlowId, docTaskId);
    const codingBoard = viewRef("harnesses", "codingBoard");
    await waitUntil(async () => {
      const tasks = (await client.view(codingBoard, { sessionId: chiefSession.id } as never)).value as Array<{
        id: string;
        status: string;
      }>;
      return tasks.find((t) => t.id === docTaskId)?.status === "completed";
    });
    await new Promise((r) => setTimeout(r, 300));

    const reviewsView = viewRef("code-reviewer-ui", "list");
    const afterDocTask = (await client.view(reviewsView, {} as never)).value as CodeReviewsView;
    expect(afterDocTask.counts.total).toBe(0);

    // 4. Task 2: Code change (`src/auth.ts`) coded in `test-coder` -> enters Review dialog (NOT merged/accepted yet!)
    //    -> `harnesses.reviewRequested` triggers Review Manager -> Code Reviewer
    //    -> 4 aspect sub-tasks assigned to itself -> skips unready `test-unready` -> runs on `test-reviewer`
    //    -> packages review into `codeReviews/*` while Task 2 is STILL paused in its Review dialog!
    const codeTaskCreate = await (
      await chiefFlow.send(
        "createTask_tasks",
        {
          assignee: "teammates.coder",
          title: "Add user auth lookup",
          goal: "CODE_CHANGE_AUTH: implement src/auth.ts",
        },
        { sessionId: chiefSession.id },
      )
    ).result();
    expect(codeTaskCreate.status).toBe("completed");
    const codeTaskId = (codeTaskCreate.output as { taskId: string }).taskId;

    // Wait for the automated review to complete BEFORE the user accepts or merges Task 2!
    const completedReview = await waitUntil(async () => {
      const data = (await client.view(reviewsView, {} as never)).value as CodeReviewsView;
      const found = data.reviews.find((r) => r.sourceTaskId === codeTaskId);
      return found?.status === "completed" && found.deliveredToTask ? found : undefined;
    }, 15_000);

    // Prove Task 2 is STILL waiting in review (in_progress, NOT completed/merged) when review finishes!
    const boardBeforeAccept = (await client.view(codingBoard, { sessionId: chiefSession.id } as never)).value as Array<{
      id: string;
      status: string;
    }>;
    expect(boardBeforeAccept.find((r) => r.id === codeTaskId)?.status).toBe("in_progress");

    expect(completedReview).toMatchObject({
      status: "completed",
      verdict: "request_changes",
      sourceTaskId: codeTaskId,
      sourceTaskTitle: "Add user auth lookup",
      codedHarness: "test-coder",
      reviewerMode: "harness",
      reviewerHarness: "test-reviewer",
      changedFiles: ["src/auth.ts"],
      deliveredToTask: true,
    });
    expect(completedReview.reviewTaskId).toBeTruthy();

    // All 4 aspect sub-tasks ran via `test-reviewer` (different from `test-coder`!).
    expect(completedReview.aspectReports.map((a) => a.aspect).sort()).toEqual([
      "Anti-Bloat",
      "Code Quality",
      "Over Engineering",
      "Security",
    ]);
    for (const aspect of completedReview.aspectReports) {
      expect(aspect.status).toBe("completed");
      expect(aspect.reviewerMode).toBe("harness");
      expect(aspect.reviewerHarness).toBe("test-reviewer");
    }

    // `test-reviewer` actually executed all 4 read-only aspect reviews; `test-unready` never ran.
    expect(alternateReviewer.runs.length).toBe(4);
    expect(unreadyReviewer.runs.length).toBe(0);

    // Each reviewer ran read-only in the coding task's OWN checkout, where the change is, never in a
    // fresh coding checkout of its own: that checkout lacks the change, and a coding task's run can
    // stop for a user review nobody sees, which is how a review hung.
    const reviewRecord = completedReview as unknown as { workspacePath: string | null };
    expect(reviewRecord.workspacePath).toBeTruthy();
    // The review read the change's diff without running the command the coding run planted.
    expect(existsSync(plantedDiffRan)).toBe(false);
    expect(alternateReviewer.runs[0]?.prompt).toContain('+  return "SELECT * FROM users WHERE id = " + id;');
    // The forged aspect task, naming the host repo and a review with no record, started no harness anywhere.
    expect(alternateReviewer.runs.some((run) => run.cwd === box.repo)).toBe(false);
    for (const run of alternateReviewer.runs) {
      expect(run.cwd).toBe(reviewRecord.workspacePath);
      expect(run.access).toBe("read-only");
      expect(existsSync(join(run.cwd, "src/auth.ts"))).toBe(true);
    }

    // The review task has a short title the model named, and a brief carrying the coding task's full ask.
    const orchestratorBrief = observed.find((c) => c.role === "code-reviewer-orchestrator")?.prompt ?? "";
    expect(orchestratorBrief).toContain("Review: User auth lookup\n");
    expect(orchestratorBrief).toContain("> CODE_CHANGE_AUTH: implement src/auth.ts");
    expect(orchestratorBrief).toContain("src/auth.ts");

    // Review Manager NEVER ran a model turn in its main UI session during automated review!
    expect(observed.filter((c) => c.role === "review-manager-chat")).toHaveLength(0);

    // Now the human accepts the review hold -> Task 2 completes, and NO duplicate review is created!
    await acceptReviewHold(client, chiefSession.id, chiefFlowId, codeTaskId);
    await waitUntil(async () => {
      const tasks = (await client.view(codingBoard, { sessionId: chiefSession.id } as never)).value as Array<{
        id: string;
        status: string;
      }>;
      return tasks.find((t) => t.id === codeTaskId)?.status === "completed";
    });
    await new Promise((r) => setTimeout(r, 300));
    const finalView = (await client.view(reviewsView, {} as never)).value as CodeReviewsView;
    expect(finalView.counts.total).toBe(1);
    expect(finalView.counts.harnessReviews).toBe(1);
    expect(finalView.counts.delivered).toBe(1);
  }, 45_000);

  it("falls back to a normal non-harness driven model when no other harness is available", async () => {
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
    const pluginKit = loaded!.kit({
      preferredHarnesses: ["test-alt-1", "test-alt-2", "test-solo-coder"],
      reviewModel: "openai/gpt-6-luna",
    }) as KitInstance;

    // ONLY `test-solo-coder` is ready; `test-alt-1` and `test-alt-2` are both NOT ready!
    const soloCoder = makeCodingHarness({
      id: "test-solo-coder",
      label: "Solo Coder",
      ready: true,
      onRun: (run) => {
        if (run.prompt.includes("CODE_CHANGE_BILLING")) {
          commitFile(
            run.cwd,
            "src/billing.ts",
            `export function charge(cents: number) {\n  return cents;\n}\n`,
            "feat: add billing helper",
          );
        }
      },
      finalMessage: (run) => (run.prompt.includes("Code Review") ? "Received review." : "Implemented billing."),
    });
    const alt1Off = makeCodingHarness({ id: "test-alt-1", label: "Alt One", ready: false, finalMessage: () => "" });
    const alt2Off = makeCodingHarness({ id: "test-alt-2", label: "Alt Two", ready: false, finalMessage: () => "" });

    const observed: Array<{ role: string; tools: string[]; prompt: string }> = [];
    const flowState = await openTeammates({
      store: join(box.root, "teammates.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      workdir: box.repo,
      runsRoot: join(box.root, "runs"),
      scriptedHarnessStepMs: 10,
      harness: "test-solo-coder",
      moreHarnesses: [soloCoder.harness, alt1Off.harness, alt2Off.harness],
      modelResolver: reviewTestModelResolver(observed),
      folders,
      kits: [pluginKit],
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

    const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
    const client = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
    const workforce = createWorkforceClient(client);

    const chiefSession = await workforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    const chiefFlowId = chiefSession.flowId ?? chiefSession.flowKind;
    const createRes = await (
      await client.flow(chiefFlowId).send(
        "createTask_tasks",
        {
          assignee: "teammates.coder",
          title: "Add billing charge helper",
          goal: "CODE_CHANGE_BILLING: implement src/billing.ts",
        },
        { sessionId: chiefSession.id },
      )
    ).result();
    const taskId = (createRes.output as { taskId: string }).taskId;

    // Review completes BEFORE accepting the review hold, falling back to non-harness model.
    const reviewsView = viewRef("code-reviewer-ui", "list");
    const completed = await waitUntil(async () => {
      const data = (await client.view(reviewsView, {} as never)).value as CodeReviewsView;
      const found = data.reviews.find((r) => r.sourceTaskId === taskId);
      return found?.status === "completed" && found.deliveredToTask ? found : undefined;
    }, 30_000);

    expect(completed).toMatchObject({
      status: "completed",
      verdict: "request_changes",
      codedHarness: "test-solo-coder",
      reviewerMode: "model",
      reviewerHarness: null,
      reviewerModel: "openai/gpt-6-luna",
      changedFiles: ["src/billing.ts"],
      deliveredToTask: true,
    });
    expect(completed.aspectReports).toHaveLength(4);
    for (const aspect of completed.aspectReports) {
      expect(aspect.reviewerMode).toBe("model");
      expect(aspect.reviewerHarness).toBeNull();
      expect(aspect.reviewerModel).toBe("openai/gpt-6-luna");
    }

    // Proves fallback non-harness model ran for all 4 aspects and `test-solo-coder` was never used to self-review!
    expect(observed.filter((c) => c.role.startsWith("aspect-model:"))).toHaveLength(4);
    expect(alt1Off.runs).toHaveLength(0);
    expect(alt2Off.runs).toHaveLength(0);
  }, 45_000);

  it("isolates codeReviews/* collection per user (multi-tenant user scope)", async () => {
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
    const pluginKit = loaded!.kit({
      preferredHarnesses: ["test-alt-off", "test-tenant-coder"],
      reviewModel: "openai/gpt-6-luna",
    }) as KitInstance;

    const tenantCoder = makeCodingHarness({
      id: "test-tenant-coder",
      label: "Tenant Coder",
      ready: true,
      onRun: (run) => {
        if (run.prompt.includes("ALICE_CODE")) {
          commitFile(run.cwd, "src/alice.ts", "export const owner = 'alice';\n", "feat: alice code");
        }
      },
      finalMessage: () => "Done.",
    });
    const altOff = makeCodingHarness({ id: "test-alt-off", label: "Alt Off", ready: false, finalMessage: () => "" });

    const flowState = await openTeammates({
      store: join(box.root, "teammates.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      user: (context) => context.request?.headers.get("x-test-user") ?? "alice",
      workdir: box.repo,
      runsRoot: join(box.root, "runs"),
      scriptedHarnessStepMs: 10,
      harness: "test-tenant-coder",
      moreHarnesses: [tenantCoder.harness, altOff.harness],
      modelResolver: reviewTestModelResolver([]),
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
    const aliceWorkforce = createWorkforceClient(alice);
    const chiefSession = await aliceWorkforce.ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    const chiefFlowId = chiefSession.flowId ?? chiefSession.flowKind;

    const createRes = await (
      await alice.flow(chiefFlowId).send(
        "createTask_tasks",
        {
          assignee: "teammates.coder",
          title: "Alice private feature",
          goal: "ALICE_CODE: implement src/alice.ts",
        },
        { sessionId: chiefSession.id },
      )
    ).result();
    const taskId = (createRes.output as { taskId: string }).taskId;

    const reviewsView = viewRef("code-reviewer-ui", "list");
    await waitUntil(async () => {
      const data = (await alice.view(reviewsView, {} as never)).value as CodeReviewsView;
      return data.reviews.find((r) => r.sourceTaskId === taskId)?.status === "completed";
    }, 30_000);

    const aliceView = (await alice.view(reviewsView, {} as never)).value as CodeReviewsView;
    const bobView = (await bob.view(reviewsView, {} as never)).value as CodeReviewsView;
    expect(aliceView.counts.total).toBe(1);
    expect(bobView.counts.total).toBe(0);
  }, 45_000);
});
