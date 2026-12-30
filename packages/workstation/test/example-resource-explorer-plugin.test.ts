/** The `resource-explorer` example plugin in the real Workstation host: what is packed and what it adds. Its screens: `example-resource-explorer-ui.test.tsx`. */
import { afterEach, describe, expect, it } from "vitest";
import { closePlugins, openPlugin, packExample } from "./example-plugin-host";

const SLUG = "resource-explorer";
// By a computed path: the plugin's own libraries are the page's, so this package's typecheck can't follow them.
const { addressOf, nameOf, readAddress, sizeText, timeOf } = await import(/* @vite-ignore */ new URL(`../../../plugins/${SLUG}/ui/model.ts`, import.meta.url).href);

afterEach(closePlugins);

describe("resource-explorer plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("adds a page and a list that build", async () => {
    const app = await openPlugin(SLUG);
    for (const slot of ["pages", "sidebars"]) {
      const fill = (await app.fills(slot)).find((one) => one.key === SLUG);
      expect(fill, slot).toBeDefined();
      expect(fill!.error, slot).toBeUndefined();
    }
  });
});

describe("resource-explorer addresses and names", () => {
  // A resource carries its own `key`, the pattern. Taking it for a record's opened a record that isn't there.
  it("opens a resource without a record, and a record whatever its key holds", () => {
    const runs = { flow: "coder", ref: "runs", key: "runs/**" };
    expect(readAddress(addressOf(runs))).toEqual({ flow: "coder", ref: "runs" });
    expect(readAddress(addressOf(runs, "runs/a b/50%.md"))).toEqual({ flow: "coder", ref: "runs", key: "runs/a b/50%.md" });
    for (const broken of [undefined, "", "left-behind", "a/%E0%A4%A"]) expect(readAddress(broken)).toBeUndefined();
  });

  it("names a collection by the part all its records share", () => {
    expect(["runs/**", "workforce/workers/*", "mine/[user]/[id]", "semanticMemory", "*"].map(nameOf)).toEqual(["runs", "workforce/workers", "mine", "semanticMemory", "*"]);
  });

  it("reads a number as a time only in a field named like one", () => {
    const now = Date.parse("2026-12-29T18:00:00Z");
    expect(timeOf("startedAt", now)?.getTime()).toBe(now);
    expect(timeOf("format", now)).toBeUndefined();
    expect(timeOf("startedAt", 12)).toBeUndefined();
    expect([999, 1_500, 25_000, 3_200_000].map(sizeText)).toEqual(["999 B", "1.5 KB", "25 KB", "3.2 MB"]);
  });
});
