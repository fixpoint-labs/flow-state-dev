/**
 * The sweep's model-free probes, run in the tree under test as a child
 * process, so a `GOAL_COMMIT` tree is probed with its own packages. Prints
 * one `__PROBES__<json>` line: each probe's name, whether it held, and what
 * it saw.
 *
 * - **Refused by name.** Each deleted attach option, given to the builder
 *   that took it, throws an error naming the option. So do a second
 *   `defineHook` of one name in a flow, a fill for a point its block places
 *   no hook block of, and a capability's fill on a block that lists it but
 *   places no hook block of the point.
 * - **One point, four sources.** A point filled from a block's config, two
 *   capabilities, a kit's hooks slot and the app runs its fills in ER-2's
 *   order: the block's own, capabilities in `uses` order, kits in install
 *   order, the app's last. Read from what the fills wrote while they ran.
 *
 * Imports are dynamic, so a tree that lacks a symbol fails that probe, not
 * the file.
 */
import { z } from "zod";
import { errorText } from "@flow-state-dev/core/helpers";

type Probe = { name: string; held: boolean; saw: string };
const probes: Probe[] = [];

/** Holds when `build` throws a message that every `names` pattern matches. */
function refused(name: string, names: RegExp[], build: () => unknown): void {
  try {
    build();
    probes.push({ name, held: false, saw: "built without an error" });
  } catch (error) {
    const message = errorText(error);
    probes.push({ name, held: names.every((re) => re.test(message)), saw: message.slice(0, 240) });
  }
}

async function main(): Promise<void> {
  const core = (await import("@flow-state-dev/core")) as Record<string, any>;
  const { defineFlow, handler, sequencer, defineCapability, defineHook, defineKit, slot } = core;
  const noop = (n: string) => handler({ name: n, inputSchema: z.any(), execute: () => ({}) });
  const run = { inputSchema: z.any(), block: noop("work") };
  const flow = (extra: Record<string, unknown>) => () => defineFlow({ kind: "closure-probe", actions: { run }, ...extra })();

  for (const field of ["onStarted", "onCompleted", "onErrored", "onFinished"]) {
    refused(`request.${field}`, [new RegExp(`request\\.${field}`), /removed/], flow({ request: { [field]: noop("old") } }));
  }
  for (const field of ["onCompleted", "onErrored"]) {
    refused(`action.${field}`, [new RegExp(`\\.${field}`), /removed/], () =>
      defineFlow({ kind: "closure-probe-entry", actions: { run: { ...run, [field]: noop("old") } } })(),
    );
  }
  for (const field of ["onCompleted", "onErrored"]) {
    refused(`block.${field}`, [new RegExp(field), /removed/], () => handler({ name: "old-block", inputSchema: z.any(), execute: () => ({}), [field]: () => {} }));
  }
  for (const field of ["onToolStarted", "onToolCompleted", "onToolErrored"]) {
    refused(`tools.${field}`, [new RegExp(`tools\\.${field}`), /removed/], flow({ tools: { [field]: () => {} } }));
  }
  const workforce = (await import("@flow-state-dev/workforce")) as Record<string, any>;
  for (const field of ["afterAnswer", "beforeAnswer"]) {
    refused(`agent.${field}`, [new RegExp(`${field} option was removed`), /answer(Started|Completed)/], () => workforce.defineAgentWorkerFlow({ [field]: noop("old") }));
  }

  if (typeof defineHook !== "function") {
    for (const name of ["two hooks of one name", "an undeclared fill", "a capability on a block that doesn't declare", "one point, four sources"]) {
      probes.push({ name, held: false, saw: "defineHook is not exported from @flow-state-dev/core" });
    }
  } else {
    const reviewed = defineHook({ name: "closure.reviewed", inputSchema: z.any() });
    const twin = defineHook({ name: "closure.reviewed", inputSchema: z.any() });
    refused("two hooks of one name", [/two hooks are named "closure\.reviewed"/], () =>
      defineFlow({ kind: "closure-twins", actions: { run: { inputSchema: z.any(), block: sequencer({ name: "twins" }).step(noop("a")).tap(reviewed.block).step(noop("b")).tap(twin.block) } } })(),
    );
    refused("an undeclared fill", [/"plain" places no "closure\.reviewed" hook block/], () =>
      defineFlow({ kind: "closure-undeclared", actions: { run: { inputSchema: z.any(), block: handler({ name: "plain", inputSchema: z.any(), hooks: { "closure.reviewed": [noop("fill")] }, execute: () => ({}) }) } } })(),
    );
    const capability = defineCapability({ name: "closure-audit", presets: { record: { hooks: { "closure.reviewed": [noop("cap-fill")] } } } });
    refused("a capability on a block that doesn't declare", [/closure-audit/, /places no "closure\.reviewed" hook block/], () =>
      defineFlow({ kind: "closure-cap", actions: { run: { inputSchema: z.any(), block: sequencer({ name: "lists", uses: [capability] }).step(noop("a")) } } })(),
    );

    // One point, four sources, read from what each fill wrote as it ran.
    const engine = (await import("@flow-state-dev/engine")) as Record<string, any>;
    const internal = (await import("@flow-state-dev/core/internal")) as Record<string, any>;
    const ran: string[] = [];
    const writes = (label: string) => handler({ name: `closure-${label}`, inputSchema: z.any(), execute: () => (ran.push(label), {}) });
    const cap = (label: string) => defineCapability({ name: `closure-cap-${label}`, presets: { record: { hooks: { "closure.reviewed": [writes(label)] } } } });
    const block = sequencer({ name: "review", uses: [cap("cap-1"), cap("cap-2")], hooks: { "closure.reviewed": [writes("own")] } }).step(noop("judge")).tap(reviewed.block);
    const host = defineKit({
      name: "closure-host",
      slots: { hooks: slot.hooks({ reviewed }) },
      install: ({ slots }: { slots: { hooks: unknown } }) => ({
        flows: [defineFlow({ kind: "closure-order", session: { [internal.SESSION_HOOK_FILLS]: slots.hooks }, actions: { run: { inputSchema: z.any(), block } } })],
      }),
    });
    const addon = defineKit({ name: "closure-addon", requires: [host], contributes: () => ({ [host.slots.hooks.reviewed]: writes("kit") }), install: () => ({ flows: [] }) });
    const state = engine.createFlowState({ kits: [addon(), host()], fill: { [host.slots.hooks.reviewed]: [writes("app")] }, stores: engine.inMemoryStores?.() ?? (await import("@flow-state-dev/engine/host")).createInMemoryStores() });
    try {
      await state.ready();
      const runtime = await state.getRuntime();
      const result = await engine.runAction({
        orgId: core.DEFAULT_ORG_ID,
        flow: runtime.registry.get("closure-order"),
        actionName: "run",
        input: {},
        userId: "u_closure",
        sessionId: "s_closure_order",
        stores: runtime.stores,
        runtimeConfig: runtime.runtimeConfig,
      });
      const want = ["own", "cap-1", "cap-2", "kit", "app"];
      probes.push({
        name: "one point, four sources",
        held: result.error === undefined && JSON.stringify(ran) === JSON.stringify(want),
        saw: `ran ${JSON.stringify(ran)}${result.error === undefined ? "" : `, error ${JSON.stringify(result.error).slice(0, 160)}`}`,
      });
    } catch (error) {
      probes.push({ name: "one point, four sources", held: false, saw: `threw: ${errorText(error).slice(0, 240)}` });
    } finally {
      await state.dispose?.();
    }
  }
}

try {
  await main();
} catch (error) {
  probes.push({ name: "the probes loaded", held: false, saw: errorText(error).slice(0, 300) });
}
process.stdout.write(`__PROBES__${JSON.stringify(probes)}\n`);
process.exit(0);
