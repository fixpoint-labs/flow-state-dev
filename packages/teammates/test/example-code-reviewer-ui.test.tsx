// @vitest-environment happy-dom
/**
 * Browser UI slot test suite for the `examples/plugins/code-reviewer`
 * Teammates plugin (server/pack/workflow/harness tests live in
 * `example-code-reviewer-plugin.test.ts`).
 *
 * Bundles both browser UI fills (`reviews-panel.tsx` and `task-review-card.tsx`)
 * through `bundleEntry` (`platform: "browser"`), evaluates the built ES modules
 * against the exact host libraries `provideHostLibraries` exposes on Teammates'
 * page, and verifies:
 * 1. `ReviewsPanel` live search, verdict filters, Inspect, Copy MD, and Delete
 *    against the real `code-reviewer-ui` flow.
 * 2. `TaskReviewCard` live in-progress and completed review rendering + `onDraft`
 *    wiring for dropping findings into the Review dialog's Request changes box.
 * 3. Inside Teammates' real `<App />` and `<TeammatePanel />`:
 *    - The left navigation bar stays untouched (`workers`, `contributors`).
 *    - The `Reviews` panel tab appears ONLY inside Review Manager's right-hand
 *      worker panel (`worker: "review-manager"`), never on other workers.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ComponentType } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bundleEntry } from "@flow-state-dev/app/kit";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { createClient } from "@flow-state-dev/client";
import * as core from "@flow-state-dev/core";
import * as coreHelpers from "@flow-state-dev/core/helpers";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { FlowProvider } from "@flow-state-dev/react";
import * as zod from "zod";
import { App } from "../src/components/App";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { rosterEntry, scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";
import { setUiFills } from "./ui-fills";

const PLUGIN_DIR = resolve(import.meta.dirname, "../../../examples/plugins/code-reviewer");
const HOST_LIBRARIES_GLOBAL = "__FLOW_STATE_HOST_LIBRARIES__";

const cleanups: Array<() => Promise<void> | void> = [];
let evalCount = 0;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function evaluateBuiltModule(file: string): Promise<Record<string, unknown>> {
  const source = `${readFileSync(file, "utf8")}\n// eval ${++evalCount}`;
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)) as Record<string, unknown>;
}

async function buildModule(entry: string, outDir: string): Promise<string> {
  const built = await bundleEntry({ entry, platform: "browser", outDir });
  if (!built.ok) throw new Error(`bundleEntry failed for ${entry}: ${built.error}`);
  const js = built.files.find((f) => f.endsWith(".js"));
  if (js === undefined) throw new Error(`bundleEntry emitted no .js for ${entry}`);
  return js;
}

type ReviewSeed = {
  id: string;
  status: "pending" | "in_progress" | "completed" | "failed";
  verdict: "approve" | "comment" | "request_changes" | null;
  sourceTaskId: string;
  sourceAttempt: number;
  sourceRound: number;
  sourceTaskTitle: string;
  sourceTaskGoal: string;
  sourceBoardSession: string;
  sourceTaskSession: string | null;
  codedHarness: string | null;
  reviewerMode: "harness" | "model" | null;
  reviewerHarness: string | null;
  reviewerModel: string | null;
  branch: string | null;
  baseCommit: string | null;
  workspacePath: string | null;
  changedFiles: string[];
  summary: string;
  aspectReports: Array<{
    aspect: string;
    subTaskId: string | null;
    status: "pending" | "completed" | "failed";
    reviewerMode: "harness" | "model";
    reviewerHarness: string | null;
    reviewerModel: string | null;
    summary: string;
    findings: Array<{
      id: string;
      aspect: string;
      severity: "critical" | "high" | "medium" | "low" | "nit";
      file: string | null;
      line: number | null;
      title: string;
      detail: string;
      suggestion: string | null;
    }>;
    completedAt: string | null;
  }>;
  findings: Array<{
    id: string;
    aspect: string;
    severity: "critical" | "high" | "medium" | "low" | "nit";
    file: string | null;
    line: number | null;
    title: string;
    detail: string;
    suggestion: string | null;
  }>;
  deliveredToTask: boolean;
  deliveryMessageId: string | null;
  deliveryError: string | null;
  reviewTaskId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

type BuiltPluginUi = {
  readonly ReviewsPanel: ComponentType<{ workerId?: string; sessionId?: string }>;
  readonly TaskReviewCard: ComponentType<{ taskId: string; sessionId: string; onDraft?: (request: string) => void }>;
  readonly seedReview: (review: ReviewSeed) => Promise<void>;
  readonly fetcher: typeof fetch;
};

async function bootBuiltPluginUi(): Promise<BuiltPluginUi> {
  const root = mkdtempSync(join(tmpdir(), "teammates-code-reviewer-ui-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));

  const flowJs = await buildModule(join(PLUGIN_DIR, "kit/flow.ts"), join(root, "flow"));
  const storeJs = await buildModule(join(PLUGIN_DIR, "kit/store.ts"), join(root, "store"));
  const g = globalThis as Record<string, unknown>;
  const prevTable = g[HOST_LIBRARIES_GLOBAL];
  g[HOST_LIBRARIES_GLOBAL] = { "@flow-state-dev/core": core, "@flow-state-dev/core/helpers": coreHelpers, zod };
  let createCodeReviewerApiFlow: (cfg: Record<string, unknown>) => FlowInstance;
  let codeReviewsResources: Record<string, unknown>;
  try {
    const flowMod = await evaluateBuiltModule(flowJs);
    const storeMod = await evaluateBuiltModule(storeJs);
    createCodeReviewerApiFlow = flowMod.createCodeReviewerApiFlow as typeof createCodeReviewerApiFlow;
    codeReviewsResources = storeMod.codeReviewsResources as Record<string, unknown>;
  } finally {
    if (prevTable === undefined) delete g[HOST_LIBRARIES_GLOBAL];
    else g[HOST_LIBRARIES_GLOBAL] = prevTable;
  }

  delete g[HOST_LIBRARIES_GLOBAL];
  provideHostLibraries({});

  const loadUi = async <P extends Record<string, unknown>>(file: string): Promise<ComponentType<P>> => {
    const js = await buildModule(join(PLUGIN_DIR, "ui", file), join(root, "ui", file));
    const mod = await evaluateBuiltModule(js);
    return mod.default as ComponentType<P>;
  };

  const [ReviewsPanel, TaskReviewCard] = await Promise.all([
    loadUi<{ workerId?: string; sessionId?: string }>("reviews-panel.tsx"),
    loadUi<{ taskId: string; sessionId: string; onDraft?: (request: string) => void }>("task-review-card.tsx"),
  ]);

  const seedAction = core.handler({
    name: "seed",
    inputSchema: zod.z.object({ review: zod.z.record(zod.z.string(), zod.z.unknown()) }),
    outputSchema: zod.z.object({ ok: zod.z.literal(true) }),
    resources: codeReviewsResources as never,
    execute: async (input, ctx) => {
      const review = input.review as ReviewSeed;
      const collection = (ctx.resources as Record<string, { create(k: string, v: unknown): Promise<unknown> }>).codeReviews!;
      await collection.create(review.id, review);
      return { ok: true as const };
    },
  });
  const seedFlow = core.defineFlow({
    kind: "test-review-seeder",
    actions: { seed: { inputSchema: seedAction.inputSchema, block: seedAction } },
  })({ id: "test-review-seeder" });

  const flowState = createFlowState({
    flows: [
      createCodeReviewerApiFlow({
        autoReview: true,
        preferredHarnesses: ["codex", "claude-code", "cursor"],
        defaultAspects: ["Security", "Code Quality", "Anti-Bloat", "Over Engineering"],
        reviewModel: "openai/gpt-6-luna",
        codeFileExtensions: [".ts", ".tsx"],
      }),
      seedFlow,
    ],
    stores: { default: { primary: inMemoryStores() } },
    resolvePrincipal: () => ({ userId: "alice", orgId: "test-org" }),
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

  const inProcess = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  const fetcher: typeof fetch = (input, init) => inProcess(input, init);
  const client = createClient({ userId: "alice", baseUrl: "", fetcher });

  let seedCounter = 0;
  const seedReview = async (review: ReviewSeed) => {
    const res = await (
      await client.flow("test-review-seeder").send("seed", { review }, { sessionId: `seed-${++seedCounter}` })
    ).result();
    if (res.status !== "completed") throw new Error(`seed failed: ${JSON.stringify(res)}`);
  };

  return { ReviewsPanel, TaskReviewCard, seedReview, fetcher };
}

function makeReview(overrides: Partial<ReviewSeed> = {}): ReviewSeed {
  const now = new Date("2026-12-15T18:00:00.000Z").toISOString();
  return {
    id: "rev-task-auth-a1",
    status: "completed",
    verdict: "request_changes",
    sourceTaskId: "task-auth",
    sourceAttempt: 1,
    sourceRound: 0,
    sourceTaskTitle: "Add SQL auth lookup",
    sourceTaskGoal: "Implement findUser in src/auth.ts",
    sourceBoardSession: "sess-board-1",
    sourceTaskSession: "sess-coder-1",
    codedHarness: "claude-code",
    reviewerMode: "harness",
    reviewerHarness: "codex",
    reviewerModel: null,
    branch: "feat/auth",
    baseCommit: "abc1234",
    workspacePath: "/tmp/repo",
    changedFiles: ["src/auth.ts", "src/db.ts"],
    aspectReports: [
      {
        aspect: "Security",
        subTaskId: "sub-sec-1",
        status: "completed",
        reviewerMode: "harness",
        reviewerHarness: "codex",
        reviewerModel: null,
        summary: "Found unsanitized SQL string interpolation in findUser.",
        findings: [],
        completedAt: now,
      },
      {
        aspect: "Anti-Bloat",
        subTaskId: "sub-bloat-1",
        status: "completed",
        reviewerMode: "harness",
        reviewerHarness: "codex",
        reviewerModel: null,
        summary: "Diff is compact with no unnecessary wrappers.",
        findings: [],
        completedAt: now,
      },
    ],
    summary: "Cross-harness review flagged a SQL injection vulnerability in src/auth.ts.",
    findings: [
      {
        id: "f-sec-1",
        aspect: "Security",
        severity: "critical",
        file: "src/auth.ts",
        line: 14,
        title: "SQL injection via template interpolation",
        detail: "User input is concatenated directly into the SQL query.",
        suggestion: "Use parameterized query bindings.",
      },
    ],
    deliveredToTask: true,
    deliveryMessageId: null,
    deliveryError: null,
    reviewTaskId: "task-review-1",
    createdAt: "2026-12-15T17:59:00.000Z",
    updatedAt: now,
    completedAt: now,
    ...overrides,
  };
}

describe("examples/plugins/code-reviewer: built browser UI fills against real code-reviewer-ui flow", () => {
  it("supports search, verdict filters, Inspect, Copy MD, and Delete inside ReviewsPanel", async () => {
    const { ReviewsPanel, seedReview, fetcher } = await bootBuiltPluginUi();

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await seedReview(
      makeReview({
        id: "rev-cross-1",
        createdAt: "2026-12-15T17:00:00.000Z",
        updatedAt: "2026-12-15T17:00:00.000Z",
        completedAt: "2026-12-15T17:00:00.000Z",
      }),
    );
    await seedReview(
      makeReview({
        id: "rev-model-2",
        sourceTaskId: "task-math",
        sourceTaskTitle: "Add formatCurrency helper",
        verdict: "approve",
        codedHarness: "claude-code",
        reviewerMode: "model",
        reviewerHarness: null,
        reviewerModel: "openai/gpt-6-luna",
        changedFiles: ["src/currency.ts"],
        aspectReports: [
          {
            aspect: "Code Quality",
            subTaskId: "sub-qual-2",
            status: "completed",
            reviewerMode: "model",
            reviewerHarness: null,
            reviewerModel: "openai/gpt-6-luna",
            summary: "Clean implementation with clear types.",
            findings: [],
            completedAt: "2026-12-15T18:00:00.000Z",
          },
        ],
        summary: "Fallback model review approved the currency helper.",
        findings: [],
        createdAt: "2026-12-15T18:00:00.000Z",
        updatedAt: "2026-12-15T18:00:00.000Z",
        completedAt: "2026-12-15T18:00:00.000Z",
      }),
    );

    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <ReviewsPanel workerId="review-manager" sessionId="sess-rm" />
      </FlowProvider>,
    );

    await screen.findByText("Add SQL auth lookup");
    expect(screen.getByText("Add formatCurrency helper")).toBeTruthy();
    expect(screen.getByText(/2 reviews · 1 cross-harness · 1 model fallback/i)).toBeTruthy();

    // Verdict filter: Approved shows only the model-fallback review.
    fireEvent.click(screen.getByRole("button", { name: "Approved (1)" }));
    expect(screen.queryByText("Add SQL auth lookup")).toBeNull();
    expect(screen.getByText("Add formatCurrency helper")).toBeTruthy();

    // Back to All + search by finding text.
    fireEvent.click(screen.getByRole("button", { name: "All (2)" }));
    const search = screen.getByRole("searchbox", { name: "Search reviews" });
    fireEvent.change(search, { target: { value: "SQL injection" } });
    expect(screen.getByText("Add SQL auth lookup")).toBeTruthy();
    expect(screen.queryByText("Add formatCurrency helper")).toBeNull();
    fireEvent.change(search, { target: { value: "" } });

    // Inspect expands changed files, aspect sub-tasks, and findings.
    const card1 = screen.getByText("Add SQL auth lookup").closest("li.cr-card") as HTMLElement;
    fireEvent.click(within(card1).getByRole("button", { name: "Inspect" }));
    expect(within(card1).getByText("src/auth.ts")).toBeTruthy();
    expect(within(card1).getByText("Aspect sub-tasks (2)")).toBeTruthy();
    expect(within(card1).getByText("SQL injection via template interpolation")).toBeTruthy();
    expect(within(card1).getByText(/Use parameterized query bindings/i)).toBeTruthy();

    // Copy MD writes formatted markdown including provenance and findings.
    fireEvent.click(within(card1).getByRole("button", { name: "Copy MD" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0]![0] as string;
    expect(copied).toContain("# Code Review (rev-cross-1) — Changes requested");
    expect(copied).toContain("- **Task:** Add SQL auth lookup (`task-auth`)");
    expect(copied).toContain("- **Coded with:** claude-code");
    expect(copied).toContain("- **Reviewed with:** codex");

    // Delete removes the review resource from `codeReviews/*`.
    fireEvent.click(within(card1).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Add SQL auth lookup")).toBeNull());
    expect(screen.getByText("Add formatCurrency helper")).toBeTruthy();
  });

  it("renders TaskReviewCard for a task in review and feeds findings into onDraft", async () => {
    const { TaskReviewCard, seedReview, fetcher } = await bootBuiltPluginUi();
    await seedReview(makeReview({ sourceTaskId: "task-auth" }));

    const onDraft = vi.fn();
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <TaskReviewCard taskId="task-auth" sessionId="sess-board-1" onDraft={onDraft} />
      </FlowProvider>,
    );

    const card = await screen.findByRole("region", { name: "Automated Code Review" });
    expect(within(card).getByText("Changes requested")).toBeTruthy();
    expect(within(card).getByText("SQL injection via template interpolation")).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: "Add to changes" }));
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(onDraft.mock.calls[0]![0]).toContain("SQL injection via template interpolation");
    expect(onDraft.mock.calls[0]![0]).toContain("src/auth.ts:14");
  });
});

describe("examples/plugins/code-reviewer: worker-scoped panel tab without touching left nav", () => {
  it("leaves Teammates' left nav bar untouched and renders Reviews only inside Review Manager's panel", async () => {
    const { ReviewsPanel } = await bootBuiltPluginUi();

    setUiFills([
      {
        slot: "panelTabs",
        key: "code-reviewer/reviews",
        title: "Reviews",
        fields: { label: "Reviews", order: 5, worker: "review-manager" },
        component: ReviewsPanel,
      },
    ]);

    // 1. Left nav bar in `<App />` has ONLY the built-in sections (`workers`, `contributors`).
    const { unmount } = render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
        <App />
      </TestProvider>,
    );
    const sidebar = screen.getByRole("navigation", { name: "Workers" });
    await waitFor(() => {
      const keys = [...sidebar.querySelectorAll<HTMLElement>("[data-sidebar-section]")].map((el) => el.dataset.sidebarSection);
      expect(keys).toEqual(["workers", "contributors"]);
    });
    unmount();

    // 2. Review Manager's right-hand `TeammatePanel` shows the `Reviews` tab first and renders ReviewsPanel.
    const rmWorker = rosterEntry({ id: "review-manager", name: "Review Manager", flow: "review-manager" });
    const otherWorker = rosterEntry({ id: "lead", name: "Lead" });

    const panelServer = scriptedServer({ speed: 0.05 });
    const panelClient = stubServer({}).client;
    const { rerender } = render(
      <TestProvider server={panelServer} client={panelClient}>
        <TeammatePanel
          worker={rmWorker}
          sessionId="sess-rm"
          openTask={undefined}
          nameOf={(id) => id}
          isCoding={() => false}
          onOpen={() => {}}
        />
      </TestProvider>,
    );

    const reviewsTab = await screen.findByRole("tab", { name: "Reviews" });
    fireEvent.click(reviewsTab);
    await screen.findByRole("searchbox", { name: "Search reviews" });

    // 3. Another worker's `TeammatePanel` does NOT show the Review Manager's `Reviews` tab.
    rerender(
      <TestProvider server={panelServer} client={panelClient}>
        <TeammatePanel
          worker={otherWorker}
          sessionId="sess-chief"
          openTask={undefined}
          nameOf={(id) => id}
          isCoding={() => false}
          onOpen={() => {}}
        />
      </TestProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Reviews" })).toBeNull());
  });
});
