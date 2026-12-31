/**
 * The keys Researcher's web search takes, one per provider `@flow-state-dev/tools`' `search` reads: what the
 * Settings screen offers beside the model and coding-agent keys, and what `doctor` names when none is set.
 * The first set wins, in the tool's own order.
 */

/** Each search provider's key, by the name its provider is shown under. */
export const SEARCH_KEYS: Readonly<Record<string, string>> = {
  PARALLEL_API_KEY: "Parallel",
  TAVILY_API_KEY: "Tavily",
  EXA_API_KEY: "Exa",
  PERPLEXITY_API_KEY: "Perplexity",
  SERPER_API_KEY: "Serper",
  BRAVE_SEARCH_API_KEY: "Brave Search",
};
