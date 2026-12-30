/**
 * Runtime `ctx.fns` construction for nested blocks.
 *
 * The build-time merge of `uses: [cap]` into a block's declared resources /
 * state schemas is covered by `mixin-block-integration.test.ts`. This
 * file covers the *runtime* half: a block that declares a mixin with an
 * `fns` factory must reach its accessors at `ctx.fns.<name>` even when it runs
 * nested inside another block (a sequencer step), not only as the root action.
 *
 * The accessors are built in core's block-run wrapper (`build-block.ts`), so
 * the contract holds regardless of nesting depth and whether or not a server
 * `executeBlock` wrapped the root.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { handler, sequencer } from "../src";
import { defineMixin } from "../src/mixin";
import { createMockContext, runForTest } from "./helpers";

describe("ctx.fns on nested blocks", () => {
  it("a nested handler reaches ctx.fns for a mixin it declares", async () => {
    const greeter = defineMixin({
      name: "greeter",
      fns: () => ({ greet: (who: string) => `hi ${who}` }),
    });

    // The handler is a sequencer STEP — it runs through core's block-run path,
    // never the server's executeBlock. Before the fix its ctx.fns was empty and
    // `ctx.fns.greeter` would be undefined, so this `greet(...)` call throws.
    const step = handler({
      name: "inner",
      inputSchema: z.string(),
      outputSchema: z.string(),
      uses: [greeter],
      execute: (name, ctx) =>
        (ctx.fns as { greeter: { greet: (w: string) => string } }).greeter.greet(name),
    });

    const seq = sequencer({ name: "outer", inputSchema: z.string() }).step(step);

    const out = await runForTest(seq, "ada", createMockContext());

    expect(out).toBe("hi ada");
  });

  it("an ancestor-built accessor is inherited untouched; a nested block only builds the caps it adds", async () => {
    let sharedBuilds = 0;
    const shared = defineMixin({
      name: "shared",
      fns: () => {
        sharedBuilds += 1;
        const build = sharedBuilds;
        return { build: () => build };
      },
    });
    const extra = defineMixin({
      name: "extra",
      fns: () => ({ tag: () => "from-extra" }),
    });

    let innerMixin: Record<string, unknown> = {};
    const step = handler({
      name: "inner",
      inputSchema: z.any(),
      outputSchema: z.any(),
      // Declares `shared` (also declared by the ancestor) plus its own `extra`.
      uses: [shared, extra],
      execute: (_input, ctx) => {
        innerMixin = { ...(ctx.fns as Record<string, unknown>) };
        return "done";
      },
    });

    // The ancestor sequencer declares `shared`, so it builds that accessor
    // first; the nested step then inherits it and adds only `extra`.
    const seq = sequencer({ name: "outer", uses: [shared] }).step(step);

    await runForTest(seq, {}, createMockContext());

    // `shared.fns` ran exactly once — the nested block inherited the ancestor's
    // accessor (skip-by-name) instead of rebuilding it.
    expect(sharedBuilds).toBe(1);
    // The nested block additively built the cap it adds...
    expect((innerMixin.extra as { tag: () => string }).tag()).toBe("from-extra");
    // ...while still seeing the inherited accessor (the ancestor's instance).
    expect((innerMixin.shared as { build: () => number }).build()).toBe(1);
  });

  it("a sequencer's declared mixin survives .connectInput()", async () => {
    const greeter = defineMixin({
      name: "greeter",
      fns: () => ({ greet: (who: string) => `hi ${who}` }),
    });

    // The step declares no mixin of its own: it can only reach
    // `ctx.fns.greeter` by inheriting the accessor its sequencer built.
    const step = handler({
      name: "inner",
      inputSchema: z.string(),
      outputSchema: z.string(),
      execute: (name, ctx) =>
        (ctx.fns as { greeter?: { greet: (w: string) => string } }).greeter?.greet(name) ??
        "no greeter",
    });

    // `.connectInput` rebuilds the chain. The rebuild must carry the
    // sequencer's `uses` forward like every other builder method, or the
    // mixin silently vanishes for the whole chain.
    const seq = sequencer({ name: "outer", inputSchema: z.string(), uses: [greeter] })
      .step(step)
      .connectInput((input: { name: string }) => input.name);

    const out = await runForTest(seq, { name: "ada" }, createMockContext());

    expect(out).toBe("hi ada");
  });
});
