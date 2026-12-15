// @vitest-environment happy-dom
/**
 * Canonical UI slot test suite for the `examples/plugins/decision-log`
 * Teammates plugin (browser half; server/pack/tool tests live in
 * `example-decision-log-plugin.test.ts`).
 *
 * Bundles every browser UI fill (`decisions-tab.tsx`, `ledger-item.tsx`,
 * `proposed-item.tsx`, `ledger-sheet.tsx`, `proposed-sheet.tsx`) through
 * `bundleEntry` (platform: `"browser"`), evaluates the built ES modules against
 * the exact host libraries `provideHostLibraries` exposes on Teammates' page,
 * and exercises all five components live against the real `decision-log` flow
 * (`kit/flow.ts`) AND inside Teammates' real `<App />`.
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
import { scriptedServer } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";
import { setUiFills } from "./ui-fills";

const PLUGIN_DIR = resolve(import.meta.dirname, "../../../examples/plugins/decision-log");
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

/** Evaluate a `bundleEntry`-built ES module via `data:` URL (matching `packages/app/test/bundle-entry.test.ts`). */
async function evaluateBuiltModule(file: string): Promise<Record<string, unknown>> {
  const source = `${readFileSync(file, "utf8")}\n// eval ${++evalCount}`;
  return (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)) as Record<string, unknown>;
}

/** Build one browser entry with `bundleEntry` and return the path to its emitted `.js` file. */
async function buildModule(entry: string, outDir: string): Promise<string> {
  const built = await bundleEntry({ entry, platform: "browser", outDir });
  if (!built.ok) throw new Error(`bundleEntry failed for ${entry}: ${built.error}`);
  const js = built.files.find((f) => f.endsWith(".js"));
  if (js === undefined) throw new Error(`bundleEntry emitted no .js for ${entry}`);
  return js;
}

type BuiltPluginUi = {
  readonly DecisionsTab: ComponentType<{ collapsed: boolean }>;
  readonly LedgerItem: ComponentType<Record<string, never>>;
  readonly ProposedItem: ComponentType<Record<string, never>>;
  readonly LedgerSheet: ComponentType<Record<string, never>>;
  readonly ProposedSheet: ComponentType<Record<string, never>>;
  readonly client: ReturnType<typeof createClient>;
  readonly fetcher: typeof fetch;
};

/**
 * Build and evaluate all five browser UI fills against Teammates' real host
 * library table, and boot the plugin's real `decision-log` flow in memory.
 */
async function bootBuiltPluginUi(config: { idPrefix?: string; defaultAuthor?: string } = {}): Promise<BuiltPluginUi> {
  const root = mkdtempSync(join(tmpdir(), "teammates-decision-log-ui-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));

  // 1. Build & load the plugin's real `decision-log` flow (`kit/flow.ts`), temporarily supplying core + zod.
  const flowJs = await buildModule(join(PLUGIN_DIR, "kit/flow.ts"), join(root, "flow"));
  const g = globalThis as Record<string, unknown>;
  const prevTable = g[HOST_LIBRARIES_GLOBAL];
  g[HOST_LIBRARIES_GLOBAL] = { "@flow-state-dev/core": core, "@flow-state-dev/core/helpers": coreHelpers, zod };
  let createDecisionLogFlow: (cfg: Record<string, unknown>) => FlowInstance;
  try {
    const flowMod = await evaluateBuiltModule(flowJs);
    createDecisionLogFlow = flowMod.createDecisionLogFlow as typeof createDecisionLogFlow;
  } finally {
    if (prevTable === undefined) delete g[HOST_LIBRARIES_GLOBAL];
    else g[HOST_LIBRARIES_GLOBAL] = prevTable;
  }

  // 2. Populate ONLY the exact host libraries Teammates' browser page supplies (no `@flow-state-dev/core`).
  delete g[HOST_LIBRARIES_GLOBAL];
  provideHostLibraries({});

  // 3. Build & evaluate all five real browser UI fills.
  const loadUi = async <P extends Record<string, unknown>>(file: string): Promise<ComponentType<P>> => {
    const js = await buildModule(join(PLUGIN_DIR, "ui", file), join(root, "ui", file));
    const mod = await evaluateBuiltModule(js);
    return mod.default as ComponentType<P>;
  };

  const [DecisionsTab, LedgerItem, ProposedItem, LedgerSheet, ProposedSheet] = await Promise.all([
    loadUi<{ collapsed: boolean }>("decisions-tab.tsx"),
    loadUi<Record<string, never>>("ledger-item.tsx"),
    loadUi<Record<string, never>>("proposed-item.tsx"),
    loadUi<Record<string, never>>("ledger-sheet.tsx"),
    loadUi<Record<string, never>>("proposed-sheet.tsx"),
  ]);

  // 4. Serve the real `decision-log` flow over `createInProcessFetch`.
  const flowState = createFlowState({
    flows: [createDecisionLogFlow(config)],
    stores: { default: { primary: inMemoryStores() } },
    resolvePrincipal: () => ({ userId: "alice", orgId: "test-org" }),
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());

  const inProcess = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  const fetcher: typeof fetch = (input, init) => inProcess(input, init);
  const client = createClient({ userId: "alice", baseUrl: "", fetcher });

  return { DecisionsTab, LedgerItem, ProposedItem, LedgerSheet, ProposedSheet, client, fetcher };
}

describe("examples/plugins/decision-log: built browser UI fills against real decision-log flow", () => {
  it("renders DecisionsTab (expanded and rail), LedgerItem, and ProposedItem with live counts", async () => {
    const { DecisionsTab, LedgerItem, ProposedItem, client, fetcher } = await bootBuiltPluginUi();

    const { rerender } = render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <DecisionsTab collapsed={false} />
        <LedgerItem />
        <ProposedItem />
      </FlowProvider>,
    );

    await screen.findByText(/No decisions yet/i);
    expect(screen.getByText("Open decision log")).toBeTruthy();
    expect(screen.getByText("Review proposed")).toBeTruthy();

    // Record a proposed decision through the real flow action -> UI updates live.
    await (
      await client.flow("decision-log").send(
        "record",
        {
          title: "Use SQLite for local storage",
          status: "proposed",
          decision: "Keep local state in SQLite.",
          tags: ["storage"],
        },
        { sessionId: "seed-1" },
      )
    ).result();

    await screen.findByText("DEC-001", {}, { timeout: 4_000 });
    expect(screen.getByText("Use SQLite for local storage")).toBeTruthy();

    const proposedBadge = screen.getByText("Review proposed").closest(".dl-item")!.querySelector(".dl-badge")!;
    await waitFor(() => expect(proposedBadge.getAttribute("data-attention")).toBe("true"), { timeout: 4_000 });
    expect(proposedBadge.textContent).toBe("1");

    // Collapsed rail mode renders compact attention badge pill.
    rerender(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <DecisionsTab collapsed={true} />
      </FlowProvider>,
    );
    const railPill = await screen.findByTitle(/1 proposed decision awaiting sign-off/i, {}, { timeout: 4_000 });
    expect(railPill.querySelector(".dl-rail-pill")?.getAttribute("data-attention")).toBe("true");
    expect(railPill.textContent).toBe("1");

    // Accept the decision -> rail pill clears attention state.
    await (
      await client.flow("decision-log").send("update", { id: "DEC-001", status: "accepted" }, { sessionId: "seed-2" })
    ).result();
    await waitFor(
      () => expect(screen.getByTitle(/1 recorded decision/i).querySelector(".dl-rail-pill")?.getAttribute("data-attention")).toBe("false"),
      { timeout: 4_000 },
    );
  });

  it("supports creating, filtering, searching, accepting, copying ADR, reopening, and deleting in LedgerSheet", async () => {
    const { LedgerSheet, fetcher } = await bootBuiltPluginUi({ idPrefix: "ADR", defaultAuthor: "Jake" });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <LedgerSheet />
      </FlowProvider>,
    );

    await screen.findByText("No decisions recorded yet");

    // Open composer and submit first decision.
    fireEvent.click(screen.getByRole("button", { name: "+ New decision" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Ship plugins as .fsd-plugin archives" } });
    fireEvent.change(screen.getByLabelText("Context"), { target: { value: "Need one shareable artifact for Desktop and CLI." } });
    fireEvent.change(screen.getByLabelText("Decision"), { target: { value: "Pack plugins into gzipped .fsd-plugin tarballs." } });
    fireEvent.change(screen.getByLabelText(/Alternatives considered/i), { target: { value: "Raw zip files\nGit-only installs" } });
    fireEvent.change(screen.getByLabelText("Consequences"), { target: { value: "Authors run pack before sharing." } });
    fireEvent.change(screen.getByLabelText(/Tags/i), { target: { value: "plugins, packaging" } });
    fireEvent.click(screen.getByRole("button", { name: "Save decision" }));

    await screen.findByText("ADR-001");
    expect(screen.getByText("Ship plugins as .fsd-plugin archives")).toBeTruthy();
    expect(screen.getByText("Raw zip files")).toBeTruthy();
    expect(screen.getByText("Git-only installs")).toBeTruthy();
    expect(screen.getByText("By Jake")).toBeTruthy();

    // Add a second (accepted) decision to test filters & search.
    fireEvent.click(screen.getByRole("button", { name: "+ New decision" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Keep Paper and Night theme tokens" } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "accepted" } });
    fireEvent.change(screen.getByLabelText("Decision"), { target: { value: "Style plugin fills with Teammates CSS variables." } });
    fireEvent.change(screen.getByLabelText(/Tags/i), { target: { value: "ux" } });
    fireEvent.click(screen.getByRole("button", { name: "Save decision" }));
    await screen.findByText("ADR-002");

    // Status tab filter.
    fireEvent.click(screen.getByRole("tab", { name: /Accepted/i }));
    expect(screen.queryByText("ADR-001")).toBeNull();
    expect(screen.getByText("ADR-002")).toBeTruthy();

    // Tag chip filter toggle.
    fireEvent.click(screen.getByRole("tab", { name: /All/i }));
    const tagToolbar = screen.getByLabelText("Filter by tag");
    fireEvent.click(within(tagToolbar).getByRole("button", { name: "#plugins" }));
    expect(screen.getByText("ADR-001")).toBeTruthy();
    expect(screen.queryByText("ADR-002")).toBeNull();
    fireEvent.click(within(tagToolbar).getByRole("button", { name: "#plugins" }));
    expect(screen.getByText("ADR-002")).toBeTruthy();

    // Search query filter.
    const search = screen.getByLabelText("Search decisions");
    fireEvent.change(search, { target: { value: "tarballs" } });
    expect(screen.getByText("ADR-001")).toBeTruthy();
    expect(screen.queryByText("ADR-002")).toBeNull();
    fireEvent.change(search, { target: { value: "" } });

    // Accept -> Reopen -> Copy ADR -> Delete.
    const card1 = screen.getByText("ADR-001").closest("article")!;
    fireEvent.click(within(card1).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(within(card1).getByText("accepted")).toBeTruthy());

    fireEvent.click(within(card1).getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(within(card1).getByText("proposed")).toBeTruthy());

    fireEvent.click(within(card1).getByRole("button", { name: "Copy ADR" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copiedMarkdown = writeText.mock.calls[0]![0] as string;
    expect(copiedMarkdown).toContain("# ADR-001: Ship plugins as .fsd-plugin archives");
    expect(copiedMarkdown).toContain("## Alternatives considered");
    expect(copiedMarkdown).toContain("- Raw zip files");

    fireEvent.click(within(card1).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("ADR-001")).toBeNull());
    expect(screen.getByText("ADR-002")).toBeTruthy();
  });

  it("triages only proposed decisions in ProposedSheet and shows All caught up when cleared", async () => {
    const { ProposedSheet, client, fetcher } = await bootBuiltPluginUi();

    await (
      await client.flow("decision-log").send(
        "record",
        { title: "Pending proposal A", status: "proposed", decision: "Adopt X." },
        { sessionId: "seed-p1" },
      )
    ).result();
    await (
      await client.flow("decision-log").send(
        "record",
        { title: "Pending proposal B", status: "proposed", decision: "Adopt Y." },
        { sessionId: "seed-p2" },
      )
    ).result();
    await (
      await client.flow("decision-log").send(
        "record",
        { title: "Already accepted", status: "accepted", decision: "Adopt Z." },
        { sessionId: "seed-a1" },
      )
    ).result();

    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <ProposedSheet />
      </FlowProvider>,
    );

    await screen.findByText("Pending proposal A");
    expect(screen.getByText("Pending proposal B")).toBeTruthy();
    expect(screen.queryByText("Already accepted")).toBeNull();

    const cardA = screen.getByText("Pending proposal A").closest("article")!;
    fireEvent.click(within(cardA).getByRole("button", { name: "Accept decision" }));
    await waitFor(() => expect(screen.queryByText("Pending proposal A")).toBeNull());

    const cardB = screen.getByText("Pending proposal B").closest("article")!;
    fireEvent.click(within(cardB).getByRole("button", { name: "Reject" }));
    await screen.findByText("All caught up");
  });
});

describe("examples/plugins/decision-log: sidebar placement and sheet dialogs inside Teammates App", () => {
  it("places Decisions between Team and Contributors and opens both plugin sheets", async () => {
    const { DecisionsTab, LedgerItem, ProposedItem, LedgerSheet, ProposedSheet } = await bootBuiltPluginUi();

    setUiFills([
      { slot: "tabs", key: "decisions", title: "Decisions", fields: { order: 15 }, component: DecisionsTab },
      { slot: "tabItems", key: "decisions/ledger", fields: { opens: "decision-log/ledger" }, component: LedgerItem },
      { slot: "tabItems", key: "decisions/proposed", fields: { opens: "decision-log/proposed" }, component: ProposedItem },
      { slot: "sheets", key: "decision-log/ledger", title: "Decision Log", component: LedgerSheet },
      { slot: "sheets", key: "decision-log/proposed", title: "Proposed Decisions", component: ProposedSheet },
    ]);

    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
        <App />
      </TestProvider>,
    );

    const sidebar = screen.getByRole("navigation", { name: "Workers" });
    await waitFor(() => {
      const keys = [...sidebar.querySelectorAll<HTMLElement>("[data-sidebar-section]")].map((el) => el.dataset.sidebarSection);
      expect(keys).toEqual(["workers", "decisions", "contributors"]);
    });

    fireEvent.click(await within(sidebar).findByRole("button", { name: /Open decision log/i }));
    const ledgerDialog = await screen.findByRole("dialog", { name: "Decision Log" });
    expect(await within(ledgerDialog).findByRole("button", { name: "+ New decision" })).toBeTruthy();

    fireEvent.click(within(sidebar).getByRole("button", { name: /Review proposed/i }));
    const proposedDialog = await screen.findByRole("dialog", { name: "Proposed Decisions" });
    expect(await within(proposedDialog).findByText("All caught up")).toBeTruthy();
  });
});
