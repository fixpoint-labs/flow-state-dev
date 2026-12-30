// @vitest-environment happy-dom
/**
 * Canonical UI slot test suite for the `examples/plugins/decision-log`
 * Workstation plugin (browser half; server/pack/tool tests live in
 * `example-decision-log-plugin.test.ts`).
 *
 * Bundles every browser UI fill (`decisions-tab.tsx`, `ledger-sheet.tsx`,
 * `decision-sheet.tsx`) through
 * `bundleEntry` (platform: `"browser"`), evaluates the built ES modules against
 * the exact host libraries `provideHostLibraries` exposes on Workstation's page,
 * and exercises all three components live against the real `decision-log` flow
 * (`kit/flow.ts`) AND inside Workstation's real `<App />`.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ComponentType, ReactNode } from "react";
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

/** What Workstation hands a panel tab, as the tab reads it. */
type TabProps = {
  openSheet: (key: string, item?: string) => void;
  SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }>;
};

type BuiltPluginUi = {
  readonly DecisionsTab: ComponentType<TabProps>;
  readonly LedgerSheet: ComponentType<Record<string, never>>;
  readonly DecisionSheet: ComponentType<{ item?: string }>;
  readonly client: ReturnType<typeof createClient>;
  readonly fetcher: typeof fetch;
};

/**
 * Build and evaluate all three browser UI fills against Workstation's real host
 * library table, and boot the plugin's real `decision-log` flow in memory.
 */
async function bootBuiltPluginUi(config: { idPrefix?: string; defaultAuthor?: string } = {}): Promise<BuiltPluginUi> {
  const root = mkdtempSync(join(tmpdir(), "workstation-decision-log-ui-"));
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

  // 2. Populate ONLY the exact host libraries Workstation's browser page supplies (no `@flow-state-dev/core`).
  delete g[HOST_LIBRARIES_GLOBAL];
  provideHostLibraries({});

  // 3. Build & evaluate all three real browser UI fills.
  const loadUi = async <P extends Record<string, unknown>>(file: string): Promise<ComponentType<P>> => {
    const js = await buildModule(join(PLUGIN_DIR, "ui", file), join(root, "ui", file));
    const mod = await evaluateBuiltModule(js);
    return mod.default as ComponentType<P>;
  };

  const [DecisionsTab, LedgerSheet, DecisionSheet] = await Promise.all([
    loadUi<TabProps>("decisions-tab.tsx"),
    loadUi<Record<string, never>>("ledger-sheet.tsx"),
    loadUi<{ item?: string }>("decision-sheet.tsx"),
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

  return { DecisionsTab, LedgerSheet, DecisionSheet, client, fetcher };
}

/** Record one decision through the real flow's `record` action. */
async function record(client: BuiltPluginUi["client"], input: Record<string, unknown>, sessionId: string): Promise<void> {
  await (await client.flow("decision-log").send("record", input, { sessionId })).result();
}

describe("examples/plugins/decision-log: built browser UI fills against real decision-log flow", () => {
  it("lists decisions in the tab by status, each a card that opens its decision, and opens the log", async () => {
    const { DecisionsTab, client, fetcher } = await bootBuiltPluginUi();
    const opened: Array<[string, string | undefined]> = [];
    // Workstation's own `SheetItem` is drawn in the App test below; here, a stand-in that records the item.
    const SheetItem: TabProps["SheetItem"] = ({ sheet, item, label, children }) => (
      <button type="button" aria-label={label} data-sheet={sheet} onClick={() => opened.push([sheet, item])}>
        {children}
      </button>
    );

    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <DecisionsTab openSheet={(key, item) => opened.push([key, item])} SheetItem={SheetItem} />
      </FlowProvider>,
    );

    await screen.findByText(/No decisions yet/i);

    // Recorded through the real flow, the tab updates live: one section per status that has any.
    await record(client, { title: "Use SQLite for local storage", status: "proposed", decision: "Keep local state in SQLite.", tags: ["storage"] }, "seed-1");
    await record(client, { title: "Ship plugins as archives", status: "accepted", decision: "Pack .fsd-plugin tarballs." }, "seed-2");
    await record(client, { title: "Use raw zips", status: "rejected", decision: "No." }, "seed-3");

    const proposed = await screen.findByRole("list", { name: "Proposed" }, { timeout: 4_000 });
    expect(within(proposed).getByRole("button", { name: "DEC-001 Use SQLite for local storage" })).toBeTruthy();
    expect(within(proposed).getByText("#storage")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Accepted" })).getByText("Ship plugins as archives")).toBeTruthy();
    expect(screen.queryByText("No decisions yet", { exact: false })).toBeNull();

    // A decided-against decision is out of the way: its section starts closed, with its count.
    const rejectedHead = screen.getByRole("button", { name: /Rejected/ });
    expect(rejectedHead.getAttribute("aria-expanded")).toBe("false");
    expect(rejectedHead.textContent).toContain("1");
    expect(screen.queryByText("Use raw zips")).toBeNull();
    fireEvent.click(rejectedHead);
    expect(within(screen.getByRole("list", { name: "Rejected" })).getByText("Use raw zips")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Superseded/ })).toBeNull();

    fireEvent.click(within(proposed).getByRole("button", { name: /DEC-001/ }));
    fireEvent.click(screen.getByRole("button", { name: /Open decision log/ }));
    expect(opened).toEqual([
      ["decision-log/decision", "DEC-001"],
      ["decision-log/ledger", undefined],
    ]);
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
    fireEvent.change(screen.getByLabelText("Decision"), { target: { value: "Style plugin fills with Workstation CSS variables." } });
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

  it("shows the one decision DecisionSheet is opened on, acts on it, and says so when it is gone", async () => {
    const { DecisionSheet, client, fetcher } = await bootBuiltPluginUi();
    await record(client, { title: "Pending proposal A", status: "proposed", decision: "Adopt X." }, "seed-p1");
    await record(client, { title: "Pending proposal B", status: "proposed", decision: "Adopt Y." }, "seed-p2");

    const { rerender } = render(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <DecisionSheet item="DEC-002" />
      </FlowProvider>,
    );

    const card = (await screen.findByText("Pending proposal B")).closest("article")!;
    expect(screen.queryByText("Pending proposal A")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(within(card).getByText("accepted")).toBeTruthy());

    fireEvent.click(within(card).getByRole("button", { name: "Delete" }));
    await screen.findByText("No decision DEC-002");

    rerender(
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <DecisionSheet item="DEC-001" />
      </FlowProvider>,
    );
    expect(await screen.findByText("Pending proposal A")).toBeTruthy();
  });
});

describe("examples/plugins/decision-log: its right-panel tab and sheet dialogs inside Workstation App", () => {
  it("adds a Decisions tab to the open teammate's right panel, leaves the left sidebar alone, and opens a decision and the log", async () => {
    const { DecisionsTab, LedgerSheet, DecisionSheet, client, fetcher } = await bootBuiltPluginUi();
    await record(client, { title: "Use SQLite for local storage", status: "proposed", decision: "Keep local state in SQLite." }, "seed-1");

    // A host serves the plugin's flow beside its own; here the flow is in memory, so each fill reads it through its own provider.
    const onFlow = <P extends object>(Fill: ComponentType<P>): ComponentType<P> =>
      function OnFlow(props: P) {
        return (
          <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
            <Fill {...props} />
          </FlowProvider>
        );
      };
    setUiFills([
      { slot: "panelTabs", key: "decisions", title: "Decisions", component: onFlow(DecisionsTab) },
      { slot: "sheets", key: "decision-log/ledger", title: "Decision Log", component: onFlow(LedgerSheet) },
      { slot: "sheets", key: "decision-log/decision", title: "Decision", component: onFlow(DecisionSheet) },
    ]);

    render(
      <TestProvider server={scriptedServer({ speed: 0.05 })} client={stubServer({}).client}>
        <App />
      </TestProvider>,
    );

    const sidebar = screen.getByRole("navigation", { name: "Workers" });
    await waitFor(() => {
      const keys = [...sidebar.querySelectorAll<HTMLElement>("[data-sidebar-section]")].map((el) => el.dataset.sidebarSection);
      expect(keys).toEqual(["workers", "sessions/workers"]);
    });
    expect([...screen.getByRole("navigation", { name: "Rail" }).querySelectorAll("[data-rail-sidebar], [data-rail-page]")].map((el) => el.getAttribute("aria-label"))).toEqual(["Direct Reports", "Sessions"]);

    // The open teammate's panel gains the tab, after the built-in ones.
    const panelRail = await screen.findByRole("tablist", { name: "Panel" });
    fireEvent.click(await within(panelRail).findByRole("tab", { name: "Decisions" }));
    const tab = await screen.findByRole("region", { name: "Decisions" });

    // A decision's card is Workstation's own: it opens the decision's sheet, marked as the open one, and closes it again.
    const decisionCard = await within(tab).findByRole("button", { name: "DEC-001 Use SQLite for local storage" }, { timeout: 4_000 });
    fireEvent.click(decisionCard);
    const decisionDialog = await screen.findByRole("dialog", { name: "Decision" });
    expect(await within(decisionDialog).findByText("Keep local state in SQLite.")).toBeTruthy();
    await waitFor(() => expect(decisionCard.getAttribute("aria-current")).toBe("true"));
    fireEvent.click(decisionCard);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Decision" })).toBeNull());

    fireEvent.click(within(tab).getByRole("button", { name: /Open decision log/i }));
    const ledgerDialog = await screen.findByRole("dialog", { name: "Decision Log" });
    expect(await within(ledgerDialog).findByRole("button", { name: "+ New decision" })).toBeTruthy();
  });
});
