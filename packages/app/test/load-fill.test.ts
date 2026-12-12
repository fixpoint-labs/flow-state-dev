// @vitest-environment happy-dom
/**
 * A fill's address is origin-rooted (`/api/flows/app-ui-fills/...`): a page on a nested route
 * must fetch it from the origin, not from under its own path. A fill's stylesheet is linked
 * into the page's head, and its load is awaited so the fill never draws unstyled.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fillHref, loadFillStylesheet } from "../src/react/load-fill";

describe("fillHref", () => {
  it("reads a root-relative address against the origin, from a page on a nested route", () => {
    expect(fillHref("/api/flows/app-ui-fills/0/usage.js?v=1", "http://localhost:4000/settings/plugins")).toBe(
      "http://localhost:4000/api/flows/app-ui-fills/0/usage.js?v=1",
    );
  });
});

describe("loadFillStylesheet", () => {
  // happy-dom refuses an external stylesheet the moment it is linked, so the link is caught on its way into
  // the head and the test plays the browser's `load` or `error` on it.
  const linked = () => {
    const append = vi.spyOn(document.head, "append").mockImplementation(() => undefined);
    return () => append.mock.calls.flat() as HTMLLinkElement[];
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("links the stylesheet into the page's head, from the origin, and settles once it has loaded", async () => {
    const links = linked();
    const loading = loadFillStylesheet("/api/flows/app-ui-fills/0/usage.css?v=1");
    const [link] = links();
    expect(link?.rel).toBe("stylesheet");
    expect(link?.href).toBe(fillHref("/api/flows/app-ui-fills/0/usage.css?v=1", document.baseURI));
    link!.dispatchEvent(new Event("load"));
    await expect(loading).resolves.toBeUndefined();
  });

  it("fails naming the address when the stylesheet doesn't load", async () => {
    const links = linked();
    const loading = loadFillStylesheet("/api/flows/app-ui-fills/0/gone.css?v=1");
    links()[0]!.dispatchEvent(new Event("error"));
    await expect(loading).rejects.toThrow("/api/flows/app-ui-fills/0/gone.css?v=1");
  });
});
