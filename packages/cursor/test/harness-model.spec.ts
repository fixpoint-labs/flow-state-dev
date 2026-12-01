// FIX-2878.
/**
 * `cursorHarness()` and the model a run is fed. A coding task's first claim
 * freezes a model and the runner feeds it, so the run must use it, params and
 * all (another variant is another model), instead of the model the value was
 * built with. With no model fed, the value's own option stands (BP-030), and
 * the value says which model that is (`defaultModel`), so a task that names
 * none freezes the model that actually runs. The block is replaced by a
 * recorder, so the options the harness hands it are what's read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ options: [] as Array<Record<string, any>> }));
vi.mock("../src/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  cursorAgent: (options: Record<string, unknown>) => (seen.options.push(options), {}),
}));

const { cursorHarness } = await import("../src/harness");

const feeds = { cwd: () => "/work", worktree: () => "/work", resume: () => null, onSession: () => {}, onUsage: () => {} };
const ctx = {} as never;
/** The model the built block resolves for a run. */
const resolved = async (built: Record<string, any>) => (typeof built.model === "function" ? await built.model(ctx) : built.model);

beforeEach(() => {
  seen.options.length = 0;
});

describe("cursorHarness and the model feed", () => {
  it("runs the fed model, its params as Cursor's selection", async () => {
    cursorHarness({ model: "composer-2" }).agent({ ...feeds, model: () => ({ id: "grok-5", params: { effort: "high" } }) });
    expect(await resolved(seen.options[0]!)).toEqual({ id: "grok-5", params: [{ id: "effort", value: "high" }] });
  });

  // `cursorAgent` refuses `model` beside `agent.model` or `send.model`, and the harness always hands
  // it a `model`: a model named in either bag must move into it, or every run fails to build.
  it.each(["agent", "send"] as const)("runs the fed model over a model named in `%s`, handing the block one model setting", async (bag) => {
    cursorHarness({ [bag]: { model: { id: "composer-2" } } }).agent({ ...feeds, model: () => "grok-5" });
    expect(seen.options[0]![bag]?.model).toBeUndefined();
    expect(await resolved(seen.options[0]!)).toBe("grok-5");
  });

  it.each(["agent", "send"] as const)("runs the model named in `%s` when the feed names none, and says which it is", async (bag) => {
    const harness = cursorHarness({ [bag]: { model: { id: "composer-2" } } });
    harness.agent({ ...feeds, model: () => undefined });
    harness.agent(feeds);
    for (const built of seen.options) {
      expect(built[bag]?.model).toBeUndefined();
      expect(await resolved(built)).toEqual({ id: "composer-2" });
    }
    expect(harness.defaultModel).toBe("composer-2");
  });

  it("runs its own option when the runner feeds no model, and says which it is", async () => {
    const harness = cursorHarness({ model: { id: "grok-5", params: [{ id: "effort", value: "low" }] } });
    harness.agent({ ...feeds, model: () => undefined });
    harness.agent(feeds);
    expect(await resolved(seen.options[0]!)).toEqual({ id: "grok-5", params: [{ id: "effort", value: "low" }] });
    expect(await resolved(seen.options[1]!)).toEqual({ id: "grok-5", params: [{ id: "effort", value: "low" }] });
    expect(harness.defaultModel).toEqual({ id: "grok-5", params: { effort: "low" } });
    // Built with no model, a local run names Cursor's own pick.
    expect(cursorHarness().defaultModel).toBe("default");
  });
});
