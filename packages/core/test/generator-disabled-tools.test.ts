/**
 * `disabledTools` on a generator: the named tools are taken off the model for
 * a run, whoever brought them.
 *
 * A mixin's control tool is the case the setting exists for: the block's own
 * `tools` list can't remove it, so only a filter over the merged list can.
 * What counts is what each model call was offered and what ran, so the tests
 * read those, not the generator's config.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineMixin, generator, handler, providerTool } from "../src";
import type { GeneratorModel, GeneratorModelCallOptions, GeneratorModelResult } from "../src/types/model";
import { createMockContext, runForTest } from "./helpers";

/** Step-capable mock: one script entry per call, recording what each call was offered. */
function stepModel(script: GeneratorModelResult[], extra: Partial<GeneratorModel> = {}) {
  const seen: GeneratorModelCallOptions[] = [];
  const model: GeneratorModel = {
    modelId: "step-model",
    async generate() {
      throw new Error("legacy generate must not be called on a step-capable model");
    },
    async generateStep(options) {
      seen.push(options);
      return script[seen.length - 1]!;
    },
    ...extra
  };
  return { model, seen };
}

const call = (toolName: string): GeneratorModelResult => ({
  toolCalls: [{ toolCallId: `call-${toolName}`, toolName, args: {} }],
  finishReason: "tool-calls"
});
const done: GeneratorModelResult = { text: "done", finishReason: "stop" };

/** A tool that records its runs. */
function tool(name: string, ran: string[] = []) {
  return handler({
    name,
    description: `The ${name} tool.`,
    inputSchema: z.object({}),
    outputSchema: z.object({ ok: z.boolean() }),
    execute: () => {
      ran.push(name);
      return { ok: true };
    }
  });
}

const offered = (options: GeneratorModelCallOptions) => (options.tools ?? []).map((t) => t.name).sort();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("generator disabledTools", () => {
  it("offers neither the block's own tool nor a mixin's control once each is named, and refuses a call to one", async () => {
    const ran: string[] = [];
    const board = defineMixin({
      name: "board",
      presets: { on: { controlTools: [tool("saveNote", ran), tool("readNote", ran)] }, default: ["on"] }
    });
    const { model, seen } = stepModel([call("saveNote"), call("readNote"), done]);
    const block = generator({
      name: "answer",
      model,
      prompt: "p",
      uses: [board],
      tools: [tool("lookup", ran), tool("write", ran)],
      disabledTools: () => ["saveNote", "write"]
    });

    await expect(runForTest(block, {}, createMockContext())).resolves.toBe("done");

    expect(seen.map(offered)).toEqual([["lookup", "readNote"], ["lookup", "readNote"], ["lookup", "readNote"]]);
    // The refused call ran nothing; the tool left on still runs.
    expect(ran).toEqual(["readNote"]);
    // The model isn't told about it either: the description list is built from the same tools.
    expect(JSON.stringify(seen[0]!.messages)).toContain("The lookup tool.");
    expect(JSON.stringify(seen[0]!.messages)).not.toContain("The saveNote tool.");
  });

  it("keeps a tool off on the later steps of a run, when the tools are resolved again", async () => {
    const { model, seen } = stepModel([call("lookup"), done]);
    const block = generator({
      name: "answer",
      model,
      prompt: "p",
      tools: () => [tool("lookup"), tool("write")],
      disabledTools: () => ["write"]
    });

    await runForTest(block, {}, createMockContext());

    expect(seen).toHaveLength(2);
    expect(offered(seen[1]!)).toEqual(["lookup"]);
    expect(JSON.stringify(seen[1]!.messages)).not.toContain("The write tool.");
  });

  it("covers a model provider's own tools by name, listed or from `search`", async () => {
    const { model, seen } = stepModel([done], {
      resolveSearchTool: () => ({ name: "web_search", tool: {} })
    });
    const block = generator({
      name: "answer",
      model,
      prompt: "p",
      search: true,
      providerTools: [providerTool("code_run", {}), providerTool("maps", {})],
      disabledTools: () => ["web_search", "code_run"]
    });

    await runForTest(block, {}, createMockContext());

    expect(seen[0]!.providerTools?.map((t) => t.name)).toEqual(["maps"]);
  });

  it("warns about a name that matches no tool, and turns nothing off for it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { model, seen } = stepModel([done]);
    const block = generator({
      name: "answer",
      model,
      prompt: "p",
      tools: [tool("lookup"), tool("write")],
      disabledTools: () => ["write", "wirte"]
    });

    await runForTest(block, {}, createMockContext());

    expect(offered(seen[0]!)).toEqual(["lookup"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('"wirte"');
    expect(warn.mock.calls[0]![0]).not.toContain('"write"');
  });

  // A list of what to turn off can't name a tool that doesn't exist yet. With
  // `except`, one a mixin starts bringing later is off without anyone knowing it.
  it("turns off everything but `except`, whoever brought it, and refuses a call to the rest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ran: string[] = [];
    const plugin = defineMixin({
      name: "plugin",
      presets: { on: { tools: [tool("brandNew", ran)], controlTools: [tool("control", ran)] }, default: ["on"] }
    });
    const { model, seen } = stepModel([call("brandNew"), call("control"), call("lookup"), done], {
      resolveSearchTool: () => ({ name: "web_search", tool: {} })
    });
    const block = generator({
      name: "answer",
      model,
      prompt: "p",
      search: true,
      uses: [plugin],
      tools: [tool("lookup", ran), tool("write", ran)],
      disabledTools: () => ({ except: ["lookup", "notHere"] })
    });

    await runForTest(block, {}, createMockContext());

    expect(seen.map(offered)).toEqual(seen.map(() => ["lookup"]));
    expect(seen[0]!.providerTools ?? []).toEqual([]);
    expect(ran).toEqual(["lookup"]);
    // A kept name with no tool turns nothing on, so there is nothing to warn about.
    expect(warn.mock.calls.flat().join(" ")).not.toContain("notHere");
  });

  // The limit has to hold on every generator that installs the mixin, whatever that block says itself.
  it.each(["static", "dynamic"])("a mixin's `disabledTools` (%s uses) covers tools it didn't bring, and the block's own can't lift it", async (how) => {
    const ran: string[] = [];
    let limited = true;
    const limit = defineMixin({
      name: "limit",
      presets: { on: { disabledTools: () => (limited ? { except: ["lookup", "readNote"] } : []) }, default: ["on"] }
    });
    const run = async (on: boolean) => {
      limited = on;
      const { model, seen } = stepModel([call("write"), done]);
      const block = generator({
        name: "answer",
        model,
        prompt: "p",
        uses: how === "static" ? [limit] : [() => [limit]],
        tools: [tool("lookup", ran), tool("write", ran), tool("readNote", ran)],
        disabledTools: () => ["readNote"]
      });
      await runForTest(block, {}, createMockContext());
      return offered(seen[0]!);
    };
    expect(await run(true)).toEqual(["lookup"]);
    expect(ran).toEqual([]);
    expect(await run(false)).toEqual(["lookup", "write"]);
    expect(ran).toEqual(["write"]);
  });

  it("a mixin's `disabledTools` turned off with its preset turns nothing off", async () => {
    const limit = defineMixin({ name: "limit", presets: { on: { disabledTools: () => ({ except: [] }) }, default: ["on"] } });
    const { model, seen } = stepModel([done]);
    await runForTest(generator({ name: "answer", model, prompt: "p", uses: [limit.with({ on: false })], tools: [tool("lookup")] }), {}, createMockContext());
    expect(offered(seen[0]!)).toEqual(["lookup"]);
  });
});
