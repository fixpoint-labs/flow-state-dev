// @vitest-environment happy-dom
/**
 * `UiSlot` and `UiRenderers`: the page's half of a UI slot. The slot reads its
 * fills through the view, starts every fill's import at once, and draws each
 * inside its own error boundary, so one slow fill holds none of the others
 * and one broken fill breaks only its own place. A renderer fill folds into
 * the registry `FlowProvider` takes, under the app's own renderers.
 *
 * The page's real module loading is the goal check's (a real browser); here
 * the import is stood in by `loadFill`, so a test controls when each resolves.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement, use, useEffect, useLayoutEffect, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { FlowProvider, ItemRenderer } from "@flow-state-dev/react";
import { useClient } from "@flow-state-dev/react/internal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedUiFill } from "../src/ui/contract";

const pending = new Map<string, { resolve: (module: unknown) => void; reject: (error: unknown) => void }>();
const pendingSheets = new Map<string, { resolve: () => void; reject: (error: unknown) => void }>();
vi.mock("../src/react/load-fill", () => ({
  importFill: (url: string) =>
    new Promise((resolve, reject) => {
      pending.set(url, { resolve, reject });
    }),
  loadFillStylesheet: (url: string) =>
    new Promise<void>((resolve, reject) => {
      pendingSheets.set(url, { resolve, reject });
    }),
}));

let listed: Record<string, ListedUiFill[]> = {};
vi.mock("@flow-state-dev/react", async (original) => {
  const actual = await original<typeof import("@flow-state-dev/react")>();
  return {
    ...actual,
    useView: (_ref: unknown, input: { slot: string }) => ({ value: listed[input.slot], stale: false, refresh: () => undefined }),
  };
});

const { UiSlot, UiRenderers, UiFill, UiFillArea, useUiSlot } = await import("../src/react/index");

const fillAt = (slot: string, key: string, extra: Partial<ListedUiFill> = {}): ListedUiFill => ({ slot, key, url: `/f/${key}.js?v=1`, ...extra }) as ListedUiFill;

async function resolveFill(url: string, component: ComponentType<any>) {
  await act(async () => {
    pending.get(url)!.resolve({ default: component });
  });
}

beforeEach(() => {
  pending.clear();
  pendingSheets.clear();
  listed = {};
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("UiSlot", () => {
  it("starts every fill's import at once, and draws each as it lands", async () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "slow"), fillAt("my-app.panels", "fast")] };
    render(createElement(UiSlot, { kit: "my-app", slot: "panels", props: { who: "ada" } }));
    // Both imports started before either resolved.
    expect([...pending.keys()]).toEqual(["/f/slow.js?v=1", "/f/fast.js?v=1"]);
    await resolveFill("/f/fast.js?v=1", ({ who }: { who: string }) => createElement("p", null, `fast for ${who}`));
    expect(screen.getByText("fast for ada")).toBeTruthy();
    await resolveFill("/f/slow.js?v=1", () => createElement("p", null, "slow"));
    expect(screen.getByText("slow")).toBeTruthy();
  });

  it("draws a fill that throws as its error in its place, and the others carry on", async () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "good"), fillAt("my-app.panels", "bad", { title: "Bad panel" })] };
    render(createElement(UiSlot, { kit: "my-app", slot: "panels" }));
    await resolveFill("/f/good.js?v=1", () => createElement("p", null, "good fill"));
    await resolveFill("/f/bad.js?v=1", () => {
      throw new Error("bad fill blew up");
    });
    expect(screen.getByText("good fill")).toBeTruthy();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Bad panel");
    expect(alert.textContent).toContain("bad fill blew up");
  });

  it("draws a fill that didn't build, or didn't load, as its error", async () => {
    listed = { "my-app.panels": [{ slot: "my-app.panels", key: "unbuilt", error: "ui/x.tsx:1: Expected" }, fillAt("my-app.panels", "unloaded")] };
    render(createElement(UiSlot, { kit: "my-app", slot: "panels" }));
    await act(async () => {
      pending.get("/f/unloaded.js?v=1")!.reject(new Error("network down"));
    });
    const alerts = screen.getAllByRole("alert").map((node) => node.textContent);
    expect(alerts).toEqual([expect.stringContaining("ui/x.tsx:1: Expected"), expect.stringContaining("network down")]);
  });

  it("draws a module with no component as its error", async () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "empty")] };
    render(createElement(UiSlot, { kit: "my-app", slot: "panels" }));
    await act(async () => {
      pending.get("/f/empty.js?v=1")!.resolve({ notDefault: 1 });
    });
    expect(screen.getByRole("alert").textContent).toMatch(/default-export a component/);
  });

  it("reads only its own slot", async () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "mine")], "other.panels": [fillAt("other.panels", "theirs")] };
    render(createElement(UiSlot, { kit: "my-app", slot: "panels" }));
    expect([...pending.keys()]).toEqual(["/f/mine.js?v=1"]);
  });

  it("imports each fill as the page's user, the one its view read names, since an import carries no body", () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "as-ada")] };
    render(createElement(FlowProvider, { userId: "ada", children: createElement(UiSlot, { kit: "my-app", slot: "panels" }) }));
    expect([...pending.keys()]).toEqual(["/f/as-ada.js?v=1&userId=ada"]);
  });

  it("loads the stylesheet a fill imports, as the page's user, and draws the fill only once both have landed", async () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "styled", { css: "/f/styled.css?v=1" }), fillAt("my-app.panels", "plain")] };
    render(createElement(FlowProvider, { userId: "ada", children: createElement(UiSlot, { kit: "my-app", slot: "panels" }) }));
    // Started with the module, not after it; and a fill with no stylesheet loads none.
    expect([...pendingSheets.keys()]).toEqual(["/f/styled.css?v=1&userId=ada"]);
    await resolveFill("/f/styled.js?v=1&userId=ada", () => createElement("p", null, "styled fill"));
    // Drawn before its stylesheet lands, the fill would flash unstyled.
    expect(screen.queryByText("styled fill")).toBeNull();
    await act(async () => {
      pendingSheets.get("/f/styled.css?v=1&userId=ada")!.resolve();
    });
    expect(screen.getByText("styled fill")).toBeTruthy();
  });

  it("draws a fill whose stylesheet didn't load as its error, saying so", async () => {
    listed = { "my-app.panels": [fillAt("my-app.panels", "unstyled", { title: "Styled panel", css: "/f/unstyled.css?v=1" })] };
    render(createElement(UiSlot, { kit: "my-app", slot: "panels" }));
    await resolveFill("/f/unstyled.js?v=1", () => createElement("p", null, "drawn unstyled"));
    await act(async () => {
      pendingSheets.get("/f/unstyled.css?v=1")!.reject(new Error("The stylesheet /f/unstyled.css?v=1 didn't load."));
    });
    expect(screen.queryByText("drawn unstyled")).toBeNull();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Styled panel, in my-app.panels, didn't load.");
    expect(alert.textContent).toContain("/f/unstyled.css?v=1 didn't load");
  });

  it("forgets an address the view no longer lists: listed again, it is imported again", async () => {
    const at = (v: number) => fillAt("my-app.panels", "rebuilt", { url: `/f/rebuilt.js?v=${v}` });
    const draw = () => createElement(UiSlot, { kit: "my-app", slot: "panels" });
    listed = { "my-app.panels": [at(10)] };
    const { rerender } = render(draw());
    await resolveFill("/f/rebuilt.js?v=10", () => createElement("p", null, "build ten"));
    expect(screen.getByText("build ten")).toBeTruthy();

    // The host restarted with a new build, then went back to the first.
    listed = { "my-app.panels": [at(11)] };
    rerender(draw());
    expect(screen.queryByText("build ten")).toBeNull();
    pending.clear();
    listed = { "my-app.panels": [at(10)] };
    rerender(draw());
    expect([...pending.keys()]).toEqual(["/f/rebuilt.js?v=10"]);
    expect(screen.queryByText("build ten")).toBeNull();
  });
});

describe("useUiSlot and UiFill: a page that lays its fills out itself", () => {
  /** Each fill in a place of the page's own, by its listed fields, drawn through `UiFill`. */
  function Laid() {
    const { fills } = useUiSlot("my-app", "tabs");
    return createElement(
      "ul",
      null,
      [...fills]
        .sort((a, b) => Number(a.fields?.order ?? 0) - Number(b.fields?.order ?? 0))
        .map((fill) => createElement("li", { key: fill.key, "data-place": fill.key }, createElement(UiFill, { fill, where: "my-app.tabs", props: { who: "ada" } }))),
    );
  }

  it("hands each fill its listed fields, and draws one fill where the page puts it", async () => {
    listed = { "my-app.tabs": [fillAt("my-app.tabs", "late", { fields: { order: 2 } }), fillAt("my-app.tabs", "early", { fields: { order: 1 } })] };
    render(createElement(Laid));
    await resolveFill("/f/late.js?v=1", ({ who }: { who: string }) => createElement("p", null, `late for ${who}`));
    await resolveFill("/f/early.js?v=1", () => createElement("p", null, "early"));
    expect([...document.querySelectorAll("[data-place]")].map((place) => place.textContent)).toEqual(["early", "late for ada"]);
  });

  it("draws a fill that throws, in the page's own layout, as its error in its place", async () => {
    listed = { "my-app.tabs": [fillAt("my-app.tabs", "broken", { title: "Bad tab" })] };
    render(createElement(Laid));
    await resolveFill("/f/broken.js?v=1", () => {
      throw new Error("tab blew up");
    });
    const alert = screen.getByRole("alert");
    expect(alert.closest("[data-place]")?.getAttribute("data-place")).toBe("broken");
    expect(alert.textContent).toContain("Bad tab, in my-app.tabs, stopped.");
  });
});

describe("a fill that breaks in a way of its own takes nothing else with it", () => {
  const url = (key: string) => `/f/${key}.js?v=1`;
  const draw = async (slot: string, component: ComponentType<any>) => {
    listed = { [slot]: [fillAt(slot, `${slot}-odd`, { title: "Odd panel" })] };
    const view = render(createElement("main", null, createElement("p", null, "the page"), createElement(UiSlot, { kit: slot.split(".")[0]!, slot: slot.split(".")[1]!, placeholder: "Loading…" })));
    await resolveFill(url(`${slot}-odd`), component);
    return view;
  };

  it.each([null, undefined, "words", 0])("draws a fill that throws %s, which is no error, as stopped", async (thrown) => {
    await draw(`odd.throws-${String(thrown)}`, () => {
      throw thrown;
    });
    expect(screen.getByText("the page")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(`Odd panel, in odd.throws-${String(thrown)}, stopped.${String(thrown)}`);
  });

  it("shows the placeholder for a fill that waits for what never comes", async () => {
    const never = new Promise<never>(() => undefined);
    await draw("odd.waits", () => use(never));
    expect(document.querySelector("main")?.textContent).toBe("the pageLoading…");
  });

  it.each([
    ["an effect", useEffect],
    ["a layout effect", useLayoutEffect],
  ])("keeps the area a fill leaves when %s of its throws as it goes away, and draws what comes next", async (_name, effect) => {
    const Leaves = () => {
      effect(() => () => {
        throw new Error("threw on the way out");
      }, []);
      return createElement("p", null, "a screen");
    };
    const fill = { key: "leaves", state: "ready", component: Leaves } as const;
    const page = (open: boolean) =>
      createElement("main", null, createElement("p", null, "the page"), createElement(UiFillArea, null, open ? createElement(UiFill, { fill, where: "my-app.pages" }) : createElement("p", null, "the next screen")));
    const { rerender } = render(page(true));
    expect(screen.getByText("a screen")).toBeTruthy();
    rerender(page(false));
    expect(screen.getByText("the page")).toBeTruthy();
    expect(screen.getByText("the next screen")).toBeTruthy();
    expect(screen.queryByText("a screen")).toBeNull();
  });

  it("settles when everything in the area throws as it goes away, however often it changes", async () => {
    const Leaves = ({ name }: { name: string }) => {
      useEffect(() => () => {
        throw new Error(`${name} left`);
      }, []);
      return createElement("p", null, name);
    };
    const page = (screen: string) => createElement(UiFillArea, null, createElement(Leaves, { key: screen, name: screen }), createElement(Leaves, { key: "card", name: "a card that stays" }));
    const { container, rerender, unmount } = render(page("screen 0"));
    // As fast as a held key goes through them.
    for (let n = 1; n <= 20; n++) rerender(page(`screen ${n}`));
    expect(container.textContent).toBe("screen 20a card that stays");
    // The whole page going takes the area with it, so here they do get out.
    expect(unmount).toThrow();
  });

  it.each([
    ["drawing", undefined],
    ["an effect", useEffect],
    ["a layout effect", useLayoutEffect],
  ])("hands on what the page's own code throws every time in %s, rather than draw it without end", async (_name, effect) => {
    const Broken = () => {
      const fail = () => {
        throw new Error("the page's own fault");
      };
      if (effect === undefined) fail();
      else effect(fail);
      return null;
    };
    const uncaught: unknown[] = [];
    // Outside `act`, which would throw it here before the root is asked.
    createRoot(document.createElement("div"), { onUncaughtError: (error) => void uncaught.push(error) }).render(createElement(UiFillArea, null, createElement(Broken)));
    await vi.waitFor(() => expect(uncaught.map(String)).toEqual(["Error: the page's own fault"]));
  });
});

describe("UiRenderers", () => {
  const dataItem = { id: "i1", type: "data", dataType: "chart", data: { n: 7 }, status: "completed" };

  it("draws a data item with the renderer fill keyed by its dataType once it loads, under the app's own", async () => {
    listed = { "item-renderers.renderers": [fillAt("item-renderers.renderers", "data:chart"), fillAt("item-renderers.renderers", "data:table")] };
    const AppTable = () => createElement("p", null, "app's table");
    render(
      createElement(
        FlowProvider,
        null,
        createElement(
          UiRenderers,
          { renderers: { data: { table: AppTable } } },
          createElement(ItemRenderer, { item: dataItem as never }),
          createElement(ItemRenderer, { item: { ...dataItem, id: "i2", dataType: "table" } as never }),
        ),
      ),
    );
    // Before the fill lands the built-in fallback draws, which for a data item is nothing.
    expect(screen.queryByText(/chart/)).toBeNull();
    await resolveFill("/f/data:chart.js?v=1", ({ item }: { item: { data: { n: number } } }) => createElement("p", null, `chart ${item.data.n}`));
    expect(screen.getByText("chart 7")).toBeTruthy();
    await resolveFill("/f/data:table.js?v=1", () => createElement("p", null, "fill's table"));
    // The app's own renderer keeps the last word.
    expect(screen.getByText("app's table")).toBeTruthy();
    expect(screen.queryByText("fill's table")).toBeNull();
  });

  it("shares the outer provider's client with everything under it, so the page holds one connection", () => {
    const seen: unknown[] = [];
    const Probe = () => {
      seen.push(useClient());
      return null;
    };
    render(createElement(FlowProvider, null, createElement(Probe), createElement(UiRenderers, null, createElement(Probe))));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
  });

  it("draws with the renderers slot under no provider at all, as a provider of its own", async () => {
    listed = { "item-renderers.renderers": [fillAt("item-renderers.renderers", "data:chart", { url: "/f/data:chart.js?v=3" })] };
    render(createElement(UiRenderers, null, createElement(ItemRenderer, { item: dataItem as never })));
    await resolveFill("/f/data:chart.js?v=3", () => createElement("p", null, "chart alone"));
    expect(screen.getByText("chart alone")).toBeTruthy();
  });

  it("keeps a renderer fill that throws in its own item's place", async () => {
    // A rebuilt fill: a new address, so the page's module cache holds nothing for it.
    listed = { "item-renderers.renderers": [fillAt("item-renderers.renderers", "data:chart", { url: "/f/data:chart.js?v=2" })] };
    render(createElement(FlowProvider, null, createElement(UiRenderers, null, createElement(ItemRenderer, { item: dataItem as never }), createElement("p", null, "rest of page"))));
    await resolveFill("/f/data:chart.js?v=2", () => {
      throw new Error("chart broke");
    });
    expect(screen.getByRole("alert").textContent).toContain("chart broke");
    expect(screen.getByText("rest of page")).toBeTruthy();
  });
});

describe("a card that throws as its item goes away", () => {
  it("leaves the page", async () => {
    listed = { "item-renderers.renderers": [fillAt("item-renderers.renderers", "data:leaving")] };
    const item = { id: "i1", type: "data", dataType: "leaving", data: {}, status: "completed" };
    const page = (shown: boolean) => createElement(FlowProvider, null, createElement(UiRenderers, null, shown ? createElement(ItemRenderer, { item: item as never }) : null, createElement("p", null, "rest of page")));
    const { rerender } = render(page(true));
    await resolveFill("/f/data:leaving.js?v=1", () => {
      useEffect(() => () => {
        throw null;
      }, []);
      return createElement("p", null, "a card");
    });
    expect(screen.getByText("a card")).toBeTruthy();
    rerender(page(false));
    expect(screen.getByText("rest of page")).toBeTruthy();
    expect(screen.queryByText("a card")).toBeNull();
  });
});

describe("provideHostLibraries", () => {
  it("adds a @flow-state-dev package to the page's table, and refuses a library a fill bundles itself", async () => {
    const { provideHostLibraries } = await import("../src/react/index");
    const { HOST_LIBRARIES_GLOBAL } = await import("../src/ui/contract");
    const ui = { Button: () => null };
    provideHostLibraries({ "@flow-state-dev/ui": ui });
    const table = (globalThis as unknown as Record<string, Record<string, unknown>>)[HOST_LIBRARIES_GLOBAL]!;
    expect(table["@flow-state-dev/ui"]).toBe(ui);
    // The page's own React is on it beside the added one.
    expect(table.react).toBe(await import("react"));
    expect(() => provideHostLibraries({ "left-pad": {} })).toThrow(/left-pad isn't a host library/);
  });
});
