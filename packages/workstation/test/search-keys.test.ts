/**
 * The keys Settings offers for web search are the ones the `search` tool reads: a name Settings
 * offers that the tool ignores saves a key that does nothing, and a provider the tool reads that
 * Settings lacks is the gap that left Researcher with no way to search.
 */
import { resolveProvider } from "@flow-state-dev/tools/search";
import { searchProviders } from "@flow-state-dev/tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCH_KEYS } from "../src/lib/search-keys";

afterEach(() => vi.unstubAllEnvs());

const clear = () => Object.keys(SEARCH_KEYS).forEach((name) => vi.stubEnv(name, ""));

describe("the web search keys Settings offers", () => {
  it.each(Object.keys(SEARCH_KEYS))("%s is a key the search tool resolves a provider from", (name) => {
    clear();
    expect(() => resolveProvider({})).toThrow(/No search provider/);
    vi.stubEnv(name, "a-key");
    expect(resolveProvider({}).apiKey).toBe("a-key");
  });

  it("cover every provider the search tool has", () => {
    clear();
    const reached = new Set<string>();
    for (const name of Object.keys(SEARCH_KEYS)) {
      clear();
      vi.stubEnv(name, "a-key");
      reached.add(resolveProvider({}).adapter.name);
    }
    // `perplexity-sonar` shares Perplexity's key; the tool picks Perplexity first.
    expect([...reached].sort()).toEqual(searchProviders.filter((provider) => provider !== "perplexity-sonar").sort());
  });
});
