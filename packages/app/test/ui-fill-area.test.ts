// @vitest-environment happy-dom
/**
 * What keeps a fill's faults in its own place: its boundary (`UiFill`), and `UiFillArea` for what it
 * throws as it goes away, when its boundary goes with it. What each protects is the rest of the page.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, use, useEffect, useLayoutEffect, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UiFill, UiFillArea } from "../src/react/index";

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a fill that breaks in a way of its own takes nothing else with it", () => {
  const draw = (component: ComponentType<any>) =>
    render(createElement("main", null, createElement("p", null, "the page"), createElement(UiFill, { fill: { key: "odd", title: "Odd panel", state: "ready", component }, where: "my-app.panels", placeholder: "Loading…" })));

  it.each([null, undefined, "words", 0])("draws a fill that throws %s, which is no error, as stopped", (thrown) => {
    draw(() => {
      throw thrown;
    });
    expect(screen.getByText("the page")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(`Odd panel, in my-app.panels, stopped.${String(thrown)}`);
  });

  it("shows the placeholder for a fill that waits for what never comes", () => {
    const never = new Promise<never>(() => undefined);
    draw(() => use(never));
    expect(document.querySelector("main")?.textContent).toBe("the pageLoading…");
  });

  it.each([
    ["an effect", useEffect],
    ["a layout effect", useLayoutEffect],
  ])("keeps the area a fill leaves when %s of its throws as it goes away, and draws what comes next", (_name, effect) => {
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

  it("settles when everything in the area throws as it goes away, however often it changes", () => {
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
