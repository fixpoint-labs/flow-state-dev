// FIX-2878.
/**
 * `codexHarness()` and the model a run is fed. A coding task's first claim
 * freezes a model and the runner feeds it, so the run must use it instead of
 * the model the value was built with. With no model fed, the value's own
 * option stands, and the value says which model that is
 * (`defaultModel`), so a task that names none freezes the model that actually
 * runs. The block is replaced by a recorder, so the options the harness hands
 * it are what's read.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ options: [] as Array<Record<string, any>> }));
vi.mock("../src/agent", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  codexAgent: (options: Record<string, unknown>) => (seen.options.push(options), {}),
}));

const { codexHarness } = await import("../src/harness");

const feeds = { cwd: () => "/work", worktree: () => "/work", resume: () => null, onSession: () => {}, onUsage: () => {} };
const ctx = {} as never;
const resolved = async (built: Record<string, any>) => (typeof built.model === "function" ? await built.model(ctx) : built.model);

beforeEach(() => {
  seen.options.length = 0;
});

describe("codexHarness and the model feed", () => {
  it("runs the fed model in place of its own option", async () => {
    codexHarness({ model: "gpt-6" }).agent({ ...feeds, model: () => "gpt-6-luna" });
    expect(await resolved(seen.options[0]!)).toBe("gpt-6-luna");
  });

  // `codexAgent` refuses `model` beside `thread.model`, so a fed resolver beside a thread model would
  // fail every run of the documented `codexHarness({ thread: { model } })` setup.
  it("runs the fed model over a thread model, handing the block one model setting", async () => {
    codexHarness({ thread: { model: "gpt-6" } }).agent({ ...feeds, model: () => "gpt-6-luna" });
    expect(seen.options[0]!.thread?.model).toBeUndefined();
    expect(await resolved(seen.options[0]!)).toBe("gpt-6-luna");
  });

  it("runs the thread model when the feed names none", async () => {
    const harness = codexHarness({ thread: { model: "gpt-6" } });
    harness.agent({ ...feeds, model: () => undefined });
    expect(seen.options[0]!.thread?.model).toBeUndefined();
    expect(await resolved(seen.options[0]!)).toBe("gpt-6");
    // With no feed, the thread options go as they came.
    harness.agent(feeds);
    expect(seen.options[1]!.thread?.model).toBe("gpt-6");
    expect(harness.defaultModel).toBe("gpt-6");
  });

  it("runs its own option when the runner feeds no model, and says which it is", async () => {
    const harness = codexHarness({ model: "gpt-6" });
    harness.agent({ ...feeds, model: () => undefined });
    harness.agent(feeds);
    expect(await resolved(seen.options[0]!)).toBe("gpt-6");
    expect(await resolved(seen.options[1]!)).toBe("gpt-6");
    expect(harness.defaultModel).toBe("gpt-6");
    // Built with no model, Codex's own default runs, which the value can't name.
    expect(codexHarness().defaultModel).toBeUndefined();
  });

  it("runs at the effort the fed model names, and at its own when it names none", async () => {
    const harness = codexHarness({ effort: "low" });
    harness.agent({ ...feeds, model: () => ({ id: "gpt-6-luna", params: { effort: "high" } }) });
    harness.agent({ ...feeds, model: () => "gpt-6-luna" });
    expect(await seen.options[0]!.effort(ctx)).toBe("high");
    expect(await resolved(seen.options[0]!)).toBe("gpt-6-luna");
    expect(await seen.options[1]!.effort(ctx)).toBe("low");
  });
});
