/**
 * Tool observers are removed and refused by name.
 *
 * Why it matters: the three tool observers no longer run. A flow or generator
 * written for them that built cleanly would silently lose its observer, so each
 * one fails at definition, naming the field it set and what to use instead
 * (BP-034: no alias).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, generator, handler } from "../src";
import { REMOVED_TOOL_OBSERVERS as REMOVED } from "../src/flow/retired-tool-observers";

const tool = handler({ name: "t", inputSchema: z.any(), execute: () => ({}) });
const chat = generator({ name: "chat", model: "m", prompt: "p", tools: [tool] });

describe("removed tool observers", () => {
  for (const key of REMOVED) {
    it(`refuses tools.${key} on a flow definition, naming it and the replacement`, () => {
      expect(() =>
        defineFlow({
          kind: "observed",
          actions: { run: { inputSchema: z.any(), block: chat } },
          tools: { [key]: () => {} } as never
        })
      ).toThrow(new RegExp(`Flow "observed" sets "tools\\.${key}", which was removed\\. To observe tool calls, read their block_trace items.*"hooks"`));
    });

    it(`refuses tools.${key} on a flow copy's options`, () => {
      const flow = defineFlow({
        kind: "observed-copy",
        actions: { run: { inputSchema: z.any(), block: chat } }
      });
      expect(() => flow({ tools: { [key]: () => {} } } as never)).toThrow(
        new RegExp(`"tools\\.${key}", which was removed`)
      );
    });

    it(`refuses flowTools.${key} on a generator`, () => {
      expect(() =>
        generator({
          name: "direct",
          model: "m",
          prompt: "p",
          tools: [tool],
          flowTools: { [key]: () => {} } as never
        })
      ).toThrow(new RegExp(`Generator "direct" sets "flowTools\\.${key}", which was removed`));
    });
  }

  it("still takes the tool defaults", () => {
    expect(() =>
      defineFlow({
        kind: "defaults-only",
        actions: { run: { inputSchema: z.any(), block: chat } },
        tools: { defaults: { timeoutMs: 1000, retry: { maxAttempts: 2, baseDelayMs: 0 } } }
      })
    ).not.toThrow();
  });
});
