// The resolve hook a plugin's bundle loads under: its dependency map (`fsd-needs`) read from its URL.
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLUGIN_MARK, PLUGIN_NEEDS_MARK, resolve } from "../src/host/plugins/host-library-hooks";

const context = (parentURL: string) => ({ parentURL, conditions: [], importAttributes: {} });
const next = async (specifier: string) => ({ url: `file:///next/${specifier}` });

/** A plugin module's URL, marked as `importKit` marks it, carrying `needs` as written. */
function marked(plugin: string, needs: string): string {
  const url = new URL(`file:///plugins/${plugin}/kit/bundle.mjs`);
  url.searchParams.set(PLUGIN_MARK, plugin);
  url.searchParams.set(PLUGIN_NEEDS_MARK, needs);
  return url.href;
}

afterEach(() => vi.restoreAllMocks());

describe("a plugin's dependency map", () => {
  it("resolves a dependency's package name to the URL its kit was imported from", async () => {
    const parent = marked("notes-extra", JSON.stringify({ tally: "file:///plugins/tally/kit/bundle.mjs?fsd-plugin=tally" }));
    expect(await resolve("tally", context(parent), next)).toEqual({ url: "file:///plugins/tally/kit/bundle.mjs?fsd-plugin=tally", format: "module", shortCircuit: true });
  });

  it("is parsed once for a module, however many bare imports that module makes", async () => {
    const parent = marked("board-extra", JSON.stringify({ tally: "file:///plugins/tally/kit/bundle.mjs" }));
    const parse = vi.spyOn(JSON, "parse");
    for (let at = 0; at < 3; at++) await resolve("tally", context(parent), next);
    expect(parse.mock.calls.filter(([text]) => text === new URL(parent).searchParams.get(PLUGIN_NEEDS_MARK)).length).toBe(1);
  });

  it("refuses a map that isn't JSON, naming the plugin", async () => {
    const parent = marked("broken-extra", "{tally:");
    await expect(resolve("tally", context(parent), next)).rejects.toThrow(/plugin "broken-extra".*fsd-needs/);
  });
});
