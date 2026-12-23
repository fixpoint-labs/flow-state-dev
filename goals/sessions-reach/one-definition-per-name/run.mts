/**
 * Goal check — one definition per name: a block in one flow reads and writes
 * the entries of a session-scoped collection both flows declare in another
 * flow's session, two shapes under one session-scoped name refuse start, and
 * index declarations isolated to their flows never clash (FIX-2943).
 *
 * **Model-free.** Real `createFlowState` hosts on in-memory stores. The flows
 * are built from blocks, and a flow declares a definition only by including a
 * block that uses it, as an app does.
 *
 * Legs (each failure is tagged with its leg):
 *   reach   the visitor flow, in its own session, writes an entry into the
 *           owner's session of the stored collection `<definition>/*` through
 *           `ctx.resources.at({ session })` (which reaches session-scoped stored
 *           collections only), and the owner flow reads the write back from its
 *           own session; then the owner writes and the visitor reads it back,
 *           and the visitor's own session's entries stay apart. Both flows
 *           include one declaring block. The rows are read through actions,
 *           never a store.
 *   clash   a flow declaring the same session-scoped collection pattern with
 *           another entry shape is refused at start, and the error names both
 *           flows and the name.
 *   isolated  two flows declaring one index name at two versions, each on a
 *           collection isolated to its flow, start, and each writes and reads
 *           a row of its own.
 *
 * Built on the goal DSL: each leg is an `.it(...)` whose bare tag is its name
 * above (`reach`, `clash`, `isolated`).
 *
 * Controls (`GOAL_CONTROL`, declared on the goal; `--list` prints them):
 *   skip-session-scope  the start-up check skips session scope. Must FAIL
 *     `clash` (the app starts), and nothing else. The goal applies it itself in
 *     setup, since the patch is to a registry prototype in this process.
 *
 * Run: pnpm tsx goals/sessions-reach/one-definition-per-name/run.mts
 * Fixture: GOAL_FIXTURE=<file in fixtures/> (default `default.json`)
 */
import { z } from "zod";
import {
  DEFAULT_ORG_ID,
  defineFlow,
  defineResourceCollection,
  handler
} from "@flow-state-dev/core";
import { createFlowRegistry, createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { loadFixture, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { errorText } from "@flow-state-dev/core/helpers";
import { goal } from "../../lib/goal.mts";

// Model-free: an ambient model ladder would only make the host refuse to build its resolver.
stripIntentOverrides();

const fixture = z
  .object({
    definition: z.string().min(1),
    reachers: z.object({ owner: z.string().min(1), visitor: z.string().min(1) }),
    clashing: z.string().min(1),
    index: z.object({ pattern: z.string().min(1), name: z.string().min(1) }),
    notes: z.object({ fromVisitor: z.string().min(1), fromOwner: z.string().min(1) })
  })
  .parse(loadFixture(import.meta.url, process.env.GOAL_FIXTURE ?? "default.json"));

const USER = "u_one_definition";
const OWNER_SESSION = "s_owner";
const VISITOR_SESSION = "s_visitor";
const DEF = fixture.definition;

// ── the declaring block, shared by both reaching flows ──────────────────────

/** The one name both reaching flows declare: a session-scoped, stored collection. */
const PATTERN = `${DEF}/*`;
const definition = defineResourceCollection({
  scope: "session",
  pattern: PATTERN,
  stateSchema: z.object({ note: z.string() })
});

const entryInput = z.object({
  op: z.enum(["write", "read"]),
  /** The session whose entries to reach; omitted, the block's own. */
  session: z.string().optional(),
  /** The entry key a write creates. */
  key: z.string().optional(),
  note: z.string().optional()
});

type Accessors = Record<
  string,
  {
    create(key: string, state: { note: string }): Promise<unknown>;
    list(): Promise<Array<{ state: { note: string } }>>;
  }
>;

/** Writes an entry into, or lists, `DEF`'s entries in this session, or in the named session through reach. */
const entry = handler({
  name: `${DEF}-entry`,
  inputSchema: entryInput,
  outputSchema: z.array(z.string()),
  resources: { [DEF]: definition },
  execute: async (input, ctx) => {
    let accessors = ctx.resources as unknown as Accessors & { at?: (where: { session: string }) => Accessors };
    if (input.session !== undefined) {
      if (typeof accessors.at !== "function") throw new Error("ctx.resources.at is not available");
      accessors = accessors.at({ session: input.session }) as typeof accessors;
    }
    const ref = accessors[DEF];
    if (ref === undefined) throw new Error(`no accessor for "${DEF}"`);
    if (input.op === "write") await ref.create(input.key ?? "entry", { note: input.note ?? "" });
    return (await ref.list()).map((row) => row.state.note).sort();
  }
});

const reachingFlow = (kind: string) =>
  defineFlow({ kind, actions: { entry: { inputSchema: entryInput, block: entry } } })();

/** A flow declaring the collection `DEF` names at session scope with another entry shape. */
function clashingFlow(kind: string) {
  const other = defineResourceCollection({
    scope: "session",
    pattern: PATTERN,
    stateSchema: z.object({ note: z.number() })
  });
  return defineFlow({
    kind,
    actions: {
      noop: {
        inputSchema: z.object({}),
        block: handler({ name: `${kind}-noop`, resources: { [DEF]: other }, execute: () => ({}) })
      }
    }
  })();
}

/** A flow declaring `index.name` at `version` on a collection isolated to the flow. */
function isolatedIndexFlow(kind: string, version: number) {
  const collection = defineResourceCollection({
    scope: "org",
    pattern: fixture.index.pattern,
    flowIsolation: true,
    stateSchema: z.object({ owner: z.string() }),
    indexes: { [fixture.index.name]: { version, value: (_key: string, state: { owner: string }) => state.owner } }
  } as never);
  const io = z.object({ key: z.string(), owner: z.string() });
  return defineFlow({
    kind,
    actions: {
      put: {
        inputSchema: io,
        block: handler({
          name: `${kind}-put`,
          inputSchema: io,
          outputSchema: z.string(),
          resources: { rows: collection },
          execute: async (input, ctx) => {
            const rows = (ctx.resources as unknown as Record<string, { create(k: string, s: unknown): Promise<unknown>; get(k: string): Promise<{ state: { owner: string } } | undefined> }>).rows!;
            await rows.create(input.key, { owner: input.owner });
            return (await rows.get(input.key))?.state.owner ?? "";
          }
        })
      }
    }
  })();
}

function host(flows: unknown[]) {
  const state = createFlowState({ flows: flows as never, stores: { default: { primary: inMemoryStores() } } });
  return async (flow: { id: string }, actionName: string, input: unknown, sessionId: string) => {
    const runtime = await state.getRuntime();
    const result = await runAction({
      flow,
      actionName,
      input,
      userId: USER,
      orgId: DEFAULT_ORG_ID,
      sessionId,
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig, logger: silentLogger }
    } as never);
    if (result.error !== undefined) throw result.error;
    return result.output;
  };
}

// ── the control ──────────────────────────────────────────────────────────────

/** `skip-session-scope`: the registry's one comparison point, with session scope taken out. */
function skipSessionScope(): void {
  const proto = Object.getPrototypeOf(createFlowRegistry()) as {
    validateScope?: (scope: string, ...rest: unknown[]) => void;
  };
  const original = proto.validateScope;
  if (typeof original !== "function") throw new Error("control: the registry has no validateScope to patch");
  proto.validateScope = function (scope: string, ...rest: unknown[]) {
    if (scope === "session") return;
    return original.call(this, scope, ...rest);
  };
}

await goal("sessions-reach › it one definition per name", { model: "n/a", issue: "FIX-2943" })
  .control("skip-session-scope", { mustFail: ["clash"] })
  .setup(({ control }) => {
    if (control === "skip-session-scope") skipSessionScope();
    return {};
  })
  .it("reach: a flow reads and writes another flow's session entries of a collection both declare", async ({ fail, over, evidence }) => {
    const owner = reachingFlow(fixture.reachers.owner);
    const visitor = reachingFlow(fixture.reachers.visitor);
    try {
      const act = host([owner, visitor]);
      await act(owner, "entry", { op: "read" }, OWNER_SESSION);
      await act(visitor, "entry", { op: "write", session: OWNER_SESSION, key: "from-visitor", note: fixture.notes.fromVisitor }, VISITOR_SESSION);
      const ownerSees = over("reach · owner's session's entries after the visitor's write", (await act(owner, "entry", { op: "read" }, OWNER_SESSION)) as string[]);
      if (!ownerSees.includes(fixture.notes.fromVisitor)) fail("reach", `the owner's session's entries lack the visitor's write (${JSON.stringify(ownerSees)})`);

      await act(owner, "entry", { op: "write", key: "from-owner", note: fixture.notes.fromOwner }, OWNER_SESSION);
      const visitorSees = over("reach · owner's session's entries read by the visitor", (await act(visitor, "entry", { op: "read", session: OWNER_SESSION }, VISITOR_SESSION)) as string[]);
      if (!visitorSees.includes(fixture.notes.fromOwner)) fail("reach", `the visitor did not read the owner's write (${JSON.stringify(visitorSees)})`);

      const visitorOwn = (await act(visitor, "entry", { op: "read" }, VISITOR_SESSION)) as string[];
      over("reach · visitor's own session's entries stay apart", visitorOwn.filter((n) => n === fixture.notes.fromVisitor), { emptyIs: "the claim: the write went to the owner's session" });
      if (visitorOwn.includes(fixture.notes.fromVisitor)) fail("reach", "the visitor's write landed in its own session's entries");
      evidence(`reach: both ways through "${PATTERN}"`);
    } catch (error) {
      fail("reach", errorText(error));
    }
  })
  .it("clash: two shapes under one session-scoped name refuse start, naming both flows and the name", async ({ fail, over, evidence }) => {
    const owner = reachingFlow(fixture.reachers.owner);
    const clashing = clashingFlow(fixture.clashing);
    let refusal: string | undefined;
    try {
      const act = host([owner, clashing]);
      await act(owner, "entry", { op: "read" }, OWNER_SESSION);
    } catch (error) {
      refusal = errorText(error);
    }
    const named = over("clash · start refusals", refusal === undefined ? [] : [refusal], { emptyIs: "only under a broken check" });
    if (named.length === 0) fail("clash", `the app started with two shapes under session-scoped "${DEF}"`);
    for (const text of named) {
      for (const flow of [fixture.reachers.owner, fixture.clashing]) {
        if (!text.includes(`"${flow}"`)) fail("clash", `the refusal does not name flow "${flow}": ${text}`);
      }
      if (!new RegExp(`\\b${DEF}\\b`).test(text)) fail("clash", `the refusal does not name "${DEF}": ${text}`);
    }
    if (named.length > 0) evidence("clash: start refused naming both flows and the name");
  })
  .it("isolated: one index name at two versions, each isolated to its flow, never clashes", async ({ fail, over, evidence }) => {
    const one = isolatedIndexFlow("isolated-one", 1);
    const two = isolatedIndexFlow("isolated-two", 2);
    try {
      const act = host([one, two]);
      const read = [
        (await act(one, "put", { key: "r1", owner: "one" }, "s_iso_1")) as string,
        (await act(two, "put", { key: "r1", owner: "two" }, "s_iso_2")) as string
      ];
      over("isolated · rows read back", read.filter((r) => r !== ""));
      if (read[0] !== "one" || read[1] !== "two") fail("isolated", `each flow should read its own row, read ${JSON.stringify(read)}`);
      else evidence(`isolated: "${fixture.index.name}" at versions 1 and 2 started, each flow kept its own row`);
    } catch (error) {
      fail("isolated", errorText(error));
    }
  })
  .run();
