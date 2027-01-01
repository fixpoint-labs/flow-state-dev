/** The `models-gallery` example plugin in the real Workstation host: what is packed, the list it reads, and why it picks a model. Its screens: `example-models-gallery-ui.test.tsx`. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { readCatalog, readFree } from "../../../plugins/models-gallery/kit/catalog";
import { bare, freeFirst, lineOf, type Mine, picks, ranked, sameModel, waits, withModel, workOf } from "../../../plugins/models-gallery/ui/rules";
import { MODEL_LIST } from "@flow-state-dev/core/helpers";
import { configSchema } from "../server/config-schema";
import { enabledModels } from "../server/model-list";
import { closePlugins, openPlugin, packExample } from "./example-plugin-host";

const SLUG = "models-gallery";
const NOW = Date.parse("2026-12-28T12:00:00Z");
const listed = (id: string, name: string, added: string, score: number | null, price: [string, string], more: object = {}) => ({
  id,
  name,
  created: Date.parse(added) / 1000,
  description: `About [${name}](/x).`,
  context_length: 400_000,
  architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  pricing: { prompt: price[0], completion: price[1] },
  supported_parameters: ["tools"],
  benchmarks: { artificial_analysis: { intelligence_index: score }, design_arena: [] },
  ...more,
});
const OPENROUTER = {
  data: [
    listed("deepseek/deepseek-v4.1-flash", "DeepSeek: DeepSeek V4.1 Flash", "2026-10-01", 40, ["0.00000002", "0.0000001"]),
    listed("openai/gpt-6-luna", "OpenAI: GPT-6 Luna", "2026-09-22", 24, ["0.0000001", "0.0000005"]),
    listed("openai/gpt-6.4-luna", "OpenAI: GPT-6.4 Luna", "2026-12-20", 30, ["0.0000002", "0.000001"]),
    listed("anthropic/claude-opus-5.6", "Anthropic: Claude Opus 5.6", "2026-12-21", 65, ["0.000004", "0.00002"]),
    listed("google/leaving", "Google: Leaving", "2026-12-20", 70, ["0.000004", "0.00002"], { expiration_date: "2027-01-10" }),
    listed("openai/gpt-6-luna:free", "OpenAI: GPT-6 Luna (free)", "2026-09-22", 24, ["0", "0"]),
    listed("~openai/gpt-latest", "OpenAI: Latest", "2026-09-22", 24, ["0.0000001", "0.0000005"]),
    listed("openrouter/auto", "Auto", "2026-09-22", null, ["-1", "-1"]),
    listed("x/no-tools", "X: No tools", "2026-12-22", 90, ["0.000001", "0.000001"], { supported_parameters: [] }),
    listed("x/draws", "X: Draws", "2026-12-22", 90, ["0.000001", "0.000001"], { architecture: { input_modalities: ["text"], output_modalities: ["text", "image"] } }),
    { id: "broken" },
  ],
};
const VERCEL = { data: [{ id: "openai/gpt-6-luna" }, { id: "anthropic/claude-opus-5.6" }, { id: "alias:deep/deepseek-v4.1-flash" }] };
const everything = readCatalog(OPENROUTER, VERCEL, NOW).models;
const models = everything.filter((one) => one.free === null);
/** What OpenRouter says of who serves one free model. */
const providers = (...all: [tag: string, up: number | null][]) => ({ data: { endpoints: all.map(([tag, up]) => ({ tag, uptime_last_30m: up })) } });
const mine: Mine[] = [{ id: "openai/gpt-6-luna", users: ["Writer", "Researcher", "Editor"], team: true }];

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await closePlugins();
});

describe("the models gallery's list", () => {
  it("keeps only what a teammate can run on, in order of use", () => {
    expect(models.map((one) => [one.id, one.used])).toEqual([
      ["deepseek/deepseek-v4.1-flash", 1],
      ["openai/gpt-6-luna", 2],
      ["openai/gpt-6.4-luna", 3],
      ["anthropic/claude-opus-5.6", 4],
      ["google/leaving", 5],
    ]);
    expect(models[3]).toMatchObject({ name: "Claude Opus 5.6", maker: "Anthropic", price: [4, 20], about: "About Anthropic: Claude Opus 5.6.", vercel: "anthropic/claude-opus-5.6" });
    // An id that would name another account when saved never gets through.
    expect(models[0]!.vercel).toBeNull();
    expect(() => readCatalog({ data: [] }, null, NOW)).toThrow("came back empty");
  });

  it("knows one model by its several spellings, and a line of models by its name", () => {
    expect(sameModel("openrouter:z-ai/glm-5.3", "zai/glm-5-3")).toBe(true);
    expect(sameModel("openai/gpt-6-luna", "openai/gpt-6.4-luna")).toBe(false);
    expect(bare("openai/gpt-6-luna:batch")).toBe("gpt-6-luna");
    // Having the one you pay for isn't having the free one, nor the other way round.
    expect(sameModel("openrouter:openai/gpt-6-luna:free", "openai/gpt-6-luna:free")).toBe(true);
    expect(sameModel("openai/gpt-6-luna:free", "openai/gpt-6-luna")).toBe(false);
    expect(lineOf("anthropic/claude-opus-5.6")).toBe(lineOf("anthropic/claude-opus-5-5"));
    expect(lineOf("deepseek/deepseek-v4.1-flash-1214")).toBe("deepseek/deepseek-flash");
    expect(lineOf("meta/llama-4-70b")).not.toBe(lineOf("meta/llama-4-8b"));
    expect(lineOf("openai/gpt-6.3-astra")).not.toBe(lineOf("openai/gpt-6-luna"));
  });

  it("picks each model you lack for a reason that is true, and never one about to go", () => {
    expect(picks(models, mine, NOW, () => true).map(({ model, why }) => [model.name, ...why])).toEqual([
      ["GPT-6.4 Luna", "Newer version of GPT-6 Luna, your team's model"],
      ["Claude Opus 5.6", "Highest overall score of any model here, not counting any about to go away"],
      ["DeepSeek V4.1 Flash", "Scores 16 points higher than GPT-6 Luna, your team's model, for no more money", "Most used of these models on OpenRouter last week"],
    ]);
    // Once you have the best, nothing is said to beat it, and a dearer model isn't sold as cheaper.
    const all = [...mine, ...models.filter((one) => one.leaves === null).map((one): Mine => ({ id: one.id, users: [], team: false }))];
    expect(picks(models, all, NOW, () => true)).toEqual([]);
  });

  it("also picks the best one you could use today, when no key reaches the best of all", () => {
    const why = picks(models, mine, NOW, (one) => one.id.startsWith("deepseek/")).find((one) => one.model.id.startsWith("deepseek/"))!.why;
    expect(why[0]).toBe("Highest overall score among the models your keys reach");
  });

  it("doesn't call a later version that scores lower an upgrade", () => {
    const worse = models.map((one) => (one.id === "openai/gpt-6.4-luna" ? { ...one, scores: { overall: 20 } } : one));
    expect(picks(worse, mine, NOW, () => true).flatMap((one) => one.why).join()).not.toContain("Newer version");
  });

  it("ranks by a score only the models that have it", () => {
    expect(ranked(models, "score", workOf("overall")).map((one) => one.scores.overall)).toEqual([70, 65, 40, 30, 24]);
    expect(ranked(models, "score", workOf("coding"))).toEqual([]);
    expect(ranked(models, "new", workOf("overall"))[0]!.id).toBe("anthropic/claude-opus-5.6");
  });
});

describe("the free models", () => {
  it("lists one apart from its paid version, with that version's scores, and not a router or one that charges another way", () => {
    const list = readCatalog({ data: [
      listed("x/one", "X: One", "2026-10-01", 40, ["0.000001", "0.000001"]),
      listed("x/one:free", "X: One  (free)", "2026-10-01", null, ["0", "0"]),
      listed("openrouter/free", "Free Models Router", "2026-10-01", null, ["0", "0"]),
      listed("x/odd:free", "X: Odd (free)", "2026-10-01", null, ["0", "0.000001"]),
      listed("x/one:batch", "X: One (batch)", "2026-10-01", 40, ["0.0000005", "0.0000005"]),
    ] }, null, NOW).models;
    expect(list.map((one) => [one.id, one.name, one.used, one.scores.overall, one.free])).toEqual([
      ["x/one", "One", 1, 40, null],
      ["x/one:free", "One (free)", 1, 40, { up: null, keepsNothing: false }],
    ]);
  });
  it("says a provider keeps nothing only when OpenRouter lists every one that serves the model", () => {
    const keepers = { data: [{ model_id: "x/one:free", tag: "a" }, { model_id: "x/two:free", tag: "b" }] };
    expect(readFree("x/one:free", providers(["a", 96.6]), keepers)).toEqual({ up: 97, keepsNothing: true });
    expect(readFree("x/one:free", providers(["a", 20], ["b", 99]), keepers)).toEqual({ up: 99, keepsNothing: false });
    expect(readFree("x/one:free", providers(["a", 99]), null).keepsNothing).toBe(false);
    // Nobody serves it, which is known, and is not the same as no answer.
    expect(readFree("x/one:free", providers(), keepers)).toEqual({ up: 0, keepsNothing: false });
    expect(readFree("x/one:free", null, keepers)).toEqual({ up: null, keepsNothing: false });
  });
  it("puts the ones that are up first, whatever their score", () => {
    const one = (id: string, up: number | null, scores: Record<string, number> = {}) => ({ ...everything[0]!, id, scores, free: { up, keepsNothing: false } });
    expect(freeFirst([...models, one("failing", 27, { overall: 60 }), one("untested", 100), one("unknown", null, { overall: 20 }), one("best", 95, { overall: 30 })]).map(({ id }) => id)).toEqual(["best", "unknown", "untested", "failing"]);
  });
});

describe("saving which models are on", () => {
  /** What Workstation then offers, starting from the list it ships. */
  const offered = (value: Record<string, unknown>) => enabledModels({ model: "openai/gpt-6-luna", off: value.modelsOff as string[], added: value.modelsAdded as string[] });
  const saved = { user: { name: "Mine" }, folder: { checks: ["pnpm test"] } };
  it("turns a model Workstation doesn't ship on and off, and keeps every other setting, since a save replaces them all", () => {
    const on = withModel(saved, "deepseek/deepseek-v4.1-flash", true);
    expect(on).toEqual({ checks: ["pnpm test"], modelsAdded: ["deepseek/deepseek-v4.1-flash"], modelsOff: [] });
    expect(offered(on)).toContain("deepseek/deepseek-v4.1-flash");
    expect(offered(withModel({ user: null, folder: on }, "deepseek/deepseek-v4.1-flash", false))).toEqual(offered({}));
  });
  it("turns one Workstation ships off and on, in either spelling, and never puts it on the list twice", () => {
    const shipped = MODEL_LIST[1]!.id;
    const off = withModel(saved, shipped, false);
    expect(offered(off)).toHaveLength(offered({}).length - 1);
    expect(offered(withModel({ user: null, folder: off }, shipped.replace("5-6", "5.6"), true))).toHaveLength(offered({}).length);
  });
  it("saves settings Workstation takes: no account in front of a model, and the one to ask first beside it", () => {
    const folder = { routeFirst: { "x/other": "vercel" } };
    const on = withModel({ user: null, folder }, "openrouter:openai/gpt-oss-2", true, "openrouter");
    expect(on).toEqual({ routeFirst: { "x/other": "vercel", "openai/gpt-oss-2": "openrouter" }, modelsAdded: ["openai/gpt-oss-2"], modelsOff: [] });
    expect(configSchema.safeParse(on).success).toBe(true);
    expect(configSchema.safeParse(withModel({ user: null, folder: on }, "openrouter:x/other", false)).success).toBe(true);
  });
  it("waits for the restart that has a model's own account asked first, also when another is added meanwhile", () => {
    const none = { user: null, folder: {} };
    const free = withModel(none, "google/gemma-5:free", true, "openrouter");
    const more = withModel({ user: null, folder: free }, "x/one", true);
    expect(waits(none, free, [])).toBe(true);
    expect(waits({ user: null, folder: free }, more, ["google/gemma-5"])).toBe(true);
    expect(waits({ user: null, folder: free }, more, ["google/gemma-5:free"])).toBe(false);
    expect(waits({ user: null, folder: free }, withModel({ user: null, folder: free }, "google/gemma-5:free", false), [])).toBe(false);
    expect(waits(none, withModel(none, "x/one", true), [])).toBe(false);
  });
  it("adds a free version beside the paid one, and takes off only the one asked for", () => {
    const both = withModel({ user: null, folder: withModel(null, "x/one", true) }, "x/one:free", true);
    expect(configSchema.safeParse(both).success).toBe(true);
    expect(offered(both)).toEqual(expect.arrayContaining(["x/one", "x/one:free"]));
    expect(offered(withModel({ user: null, folder: both }, "x/one:free", false))).toContain("x/one");
  });
  it("starts from the user's own lists while the folder has none, or a change would drop the rest", () => {
    const user = { modelsAdded: ["x/from-user"], modelsOff: ["x/off"] };
    expect(withModel({ user, folder: null }, "x/new", true)).toEqual({ modelsAdded: ["x/from-user", "x/new"], modelsOff: ["x/off"] });
  });
});

describe("models-gallery plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("fetches the list, says which account serves each model, and keeps it over a restart and a failed fetch", async () => {
    const sent: { url: string; init?: RequestInit }[] = [];
    let down = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push({ url: String(url), init });
      if (down) return new Response("", { status: 503 });
      if (String(url).endsWith("/endpoints")) return Response.json(providers(["a", 100]));
      if (String(url).endsWith("/zdr")) return Response.json({ data: [{ model_id: "openai/gpt-6-luna:free", tag: "a" }] });
      return Response.json(String(url).includes("openrouter") ? OPENROUTER : VERCEL);
    });
    vi.stubEnv("AI_GATEWAY_API_KEY", "made-up");
    vi.stubEnv("ANTHROPIC_API_KEY", "made-up-too");
    let app = await openPlugin(SLUG);
    type Shown = { catalog: { at: number; models: { id: string; free: unknown; served: { via: string | null; id: string | null } }[] } | null };
    const show = async (user = "alice", input: object = {}) => (await app.client(user).view(viewRef(SLUG, "show"), input as never)).value as Shown;
    const refresh = async () => (await app.client().flow(SLUG).send("refresh", {}, { sessionId: "s1" })).result();

    expect((await show()).catalog).toBeNull();
    expect((await refresh()).status).toBe("completed");
    const served = async (input?: object) => Object.fromEntries((await show("alice", input)).catalog!.models.map((one) => [one.id, one.served]));
    expect(await served()).toMatchObject({
      "anthropic/claude-opus-5.6": { via: "anthropic key", id: "anthropic/claude-opus-5.6" },
      "openai/gpt-6-luna": { via: "Vercel AI Gateway", id: "openai/gpt-6-luna" },
      // The only account that could serve it doesn't list it.
      "openai/gpt-6.4-luna": { via: "Vercel AI Gateway", id: null },
    });
    // The order set in Settings decides, as it does for the app's own calls.
    expect((await served({ order: ["openrouter"] }))["openai/gpt-6-luna"]).toEqual({ via: null, id: null });
    expect(JSON.stringify(await show())).not.toContain("made-up");
    // The requests say nothing about who asks.
    expect(sent.map((one) => one.url)).toEqual(["https://openrouter.ai/api/v1/models?sort=top-weekly", "https://ai-gateway.vercel.sh/v1/models", "https://openrouter.ai/api/v1/endpoints/zdr", "https://openrouter.ai/api/v1/models/openai/gpt-6-luna:free/endpoints"]);
    expect((await show()).catalog!.models.find((one) => one.id.endsWith(":free"))!.free).toEqual({ up: 100, keepsNothing: true });
    expect(sent.every((one) => one.init?.headers === undefined && one.init?.body === undefined && one.init?.redirect === "error")).toBe(true);
    expect((await show("bob")).catalog).toBeNull();

    down = true;
    expect((await refresh()).status).not.toBe("completed");
    app = await app.restart();
    expect((await show()).catalog!.models).toHaveLength(6);
  });

  it("reaches every maker's models with one OpenRouter key", async () => {
    const makers = ["mistralai/mistral-6", "x-ai/grok-5", "tencent/hy4", "openai/gpt-6-luna"];
    const list = { data: makers.map((id) => listed(id, `Maker: ${id}`, "2026-10-01", 30, ["0.0000001", "0.0000005"])) };
    vi.stubGlobal("fetch", async (url: string) => (String(url).includes("openrouter") ? Response.json(list) : Response.json(VERCEL)));
    vi.stubEnv("OPENROUTER_API_KEY", "made-up");
    const app = await openPlugin(SLUG);
    await (await app.client().flow(SLUG).send("refresh", {}, { sessionId: "s1" })).result();
    const shown = (await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { catalog: { models: { served: unknown }[] } };
    expect(shown.catalog.models.map((one) => one.served)).toEqual(makers.map((id) => ({ via: "OpenRouter", id })));
  });

  it("has OpenRouter serve a free model, and no other account that Settings would ask before it", async () => {
    const list = { data: [listed("google/gemma-5:free", "Google: Gemma 5 (free)", "2026-10-01", 30, ["0", "0"])] };
    vi.stubGlobal("fetch", async (url: string) => (String(url).includes("/models?") ? Response.json(list) : Response.json(VERCEL)));
    for (const name of ["GOOGLE_GENERATIVE_AI_API_KEY", "AI_GATEWAY_API_KEY"]) vi.stubEnv(name, "made-up");
    const app = await openPlugin(SLUG);
    await (await app.client().flow(SLUG).send("refresh", {}, { sessionId: "s1" })).result();
    const served = async (input: object = {}) => ((await app.client().view(viewRef(SLUG, "show"), input as never)).value as { catalog: { models: { served: unknown }[] } }).catalog.models[0]!.served;
    expect(await served()).toEqual({ via: null, id: null });
    vi.stubEnv("OPENROUTER_API_KEY", "made-up");
    expect(await served()).toEqual({ via: "OpenRouter", id: "google/gemma-5:free", first: "openrouter" });
    expect(await served({ order: ["openrouter", "direct", "vercel"] })).toEqual({ via: "OpenRouter", id: "google/gemma-5:free" });
  });

  it("asks a gateway for an open model its maker's own key can't run, and doesn't guess what an unread gateway serves", async () => {
    const open = { data: [listed("openai/gpt-oss-2", "OpenAI: gpt-oss 2", "2026-10-01", 30, ["0.0000001", "0.0000005"], { is_open_weight: true })] };
    vi.stubGlobal("fetch", async (url: string) => (String(url).includes("openrouter") ? Response.json(open) : new Response("", { status: 503 })));
    vi.stubEnv("OPENAI_API_KEY", "made-up");
    const app = await openPlugin(SLUG);
    expect((await (await app.client().flow(SLUG).send("refresh", {}, { sessionId: "s1" })).result()).status).toBe("completed");
    const served = async () => ((await app.client().view(viewRef(SLUG, "show"), {} as never)).value as { catalog: { models: { served: unknown }[] } }).catalog.models[0]!.served;
    expect(await served()).toEqual({ via: null, id: null });
    vi.stubEnv("AI_GATEWAY_API_KEY", "made-up");
    expect(await served()).toEqual({ via: "Vercel AI Gateway", id: null, unread: true });
    // Settings must ask OpenRouter first, or OpenAI's own API would be sent it.
    vi.stubEnv("OPENROUTER_API_KEY", "made-up");
    expect(await served()).toEqual({ via: "OpenRouter", id: "openai/gpt-oss-2", first: "openrouter" });
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(await served()).toEqual({ via: "OpenRouter", id: "openai/gpt-oss-2" });
  });

  it("adds a page that builds", async () => {
    const app = await openPlugin(SLUG);
    const page = (await app.fills("pages")).find((one) => one.key === SLUG);
    expect(page).toBeDefined();
    expect(page!.error).toBeUndefined();
  });
});
