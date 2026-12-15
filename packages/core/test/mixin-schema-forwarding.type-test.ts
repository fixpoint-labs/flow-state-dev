/**
 * Type-level tests for mixin schema forwarding (FIX-616, Steps 1-2).
 *
 * These tests validate that schemas declared on a mixin
 * (`sessionStateSchema`, `resources`, `targetStateSchemas`,
 * `sequencerStateSchema`, `stateSchema`) are forwarded into consumer blocks'
 * ctx via the `InferMixin*` utilities — without requiring the consumer
 * to re-declare the schemas.
 *
 * Coverage:
 *   - Empty `uses` arrays → each utility resolves to `{}`
 *   - Single-cap forwarding for each axis (session/resources/targets/sequencer/own-state)
 *   - Multi-mixin intersection merges non-overlapping keys
 *   - Wrong-slot regression: a mixin declaring only resources must
 *     not leak into the session-state inference (slot-position check)
 *   - `.with()` forwarding preserves inferred shapes
 *   - `sessionStateType` escape hatch overrides the inferred shape
 *   - Setting an escape hatch field without its schema is a compile error
 */
import { z } from "zod";
import { defineMixin } from "../src/mixin/define-mixin";
import { defineResource } from "../src/types/resource";
import type {
  InferMixinOwnState,
  InferMixinResources,
  InferMixinSequencerState,
  InferMixinSessionState,
  InferMixinTargets,
} from "../src/mixin/types";
import type { StateRef } from "../src/types/block";
import type { ResourceRef } from "../src/types/resource";

// ── Minimal type-level assertion helpers ─────────────────────────────
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;

// ── Mixins for testing ─────────────────────────────────────────

const sessionMixin = defineMixin({
  name: "session",
  sessionStateSchema: z.object({ ticker: z.string() }),
});

const otherSessionMixin = defineMixin({
  name: "otherSession",
  sessionStateSchema: z.object({ count: z.number() }),
});

const memoryResource = defineResource({
  ref: "memory",
  scope: "session",
  stateSchema: z.object({ entries: z.array(z.string()) }),
});

const resourcesMixin = defineMixin({
  name: "withResources",
  resources: { memories: memoryResource },
});

const targetsMixin = defineMixin({
  name: "withTargets",
  targetStateSchemas: { draft: z.object({ body: z.string() }) },
});

const sequencerMixin = defineMixin({
  name: "withSequencer",
  sequencerStateSchema: z.object({ step: z.number() }),
});

const ownStateMixin = defineMixin({
  name: "withOwnState",
  stateSchema: z.object({ loaded: z.array(z.string()) }),
});

// ── Empty uses → each utility is `{}` ────────────────────────────────

type EmptySession = InferMixinSessionState<readonly []>;
type EmptyResources = InferMixinResources<readonly []>;
type EmptyTargets = InferMixinTargets<readonly []>;
type EmptySequencer = InferMixinSequencerState<readonly []>;
type EmptyOwnState = InferMixinOwnState<readonly []>;

const _emptySession: EmptySession = {};
const _emptyResources: EmptyResources = {};
const _emptyTargets: EmptyTargets = {};
const _emptySequencer: EmptySequencer = {};
const _emptyOwnState: EmptyOwnState = {};

// ── Single mixin — session state forwarding ─────────────────────

type SingleSession = InferMixinSessionState<readonly [typeof sessionMixin]>;
const _ticker: SingleSession["ticker"] = "AAPL";

// ── Multi-mixin — non-overlapping session-state keys merge ──────

type TwoSession = InferMixinSessionState<
  readonly [typeof sessionMixin, typeof otherSessionMixin]
>;
const _twoTicker: TwoSession["ticker"] = "AAPL";
const _twoCount: TwoSession["count"] = 1;

// ── Wrong-slot regression: resources-only cap must not leak ──────────
// Slot positions: 5=sessionState, 6=resources, 7=targets, 8=sequencer, 9=ownState.
// If slots were swapped, declaring only `resources` would surface in
// session-state inference — assert it doesn't.

type ResourcesOnlySession = InferMixinSessionState<
  readonly [typeof resourcesMixin]
>;
const _resourcesOnlySession: ResourcesOnlySession = {};
void _resourcesOnlySession;

// ── .with() forwarding preserves session-state shape ─────────────────

const presetMixin = defineMixin({
  name: "preset",
  sessionStateSchema: z.object({ ticker: z.string() }),
  presets: {
    tools: { sessionStateSchema: z.object({ ticker: z.string() }) },
  },
});

type RawMixin = InferMixinSessionState<readonly [typeof presetMixin]>;
type ConfiguredMixinShape = InferMixinSessionState<
  readonly [ReturnType<typeof presetMixin.with>]
>;

// Both must accept the same value — i.e. the inferred shape survives .with().
const _raw: RawMixin["ticker"] = "AAPL";
const _configured: ConfiguredMixinShape["ticker"] = "AAPL";

// ── Escape hatch — `sessionStateType` overrides inferred shape ───────

// The schema infers to `Record<string, string>` — concrete enough that the
// `.exact` access would be `string` (or fail) without the escape hatch. The
// override then forces the type to `{ exact: number }`, and the assertion
// below would fail to compile if the override path weren't active.
const escapeMixin = defineMixin({
  name: "escape",
  sessionStateSchema: z.record(z.string()),
  // Carries no runtime value; only the type position matters.
  sessionStateType: undefined as unknown as { exact: number },
});

type EscapeSession = InferMixinSessionState<readonly [typeof escapeMixin]>;
type _escapeOverrideWins = Assert<Equal<EscapeSession["exact"], number>>;

// ── Escape hatch enforcement (negative) ──────────────────────────────
// Setting `sessionStateType` without `sessionStateSchema` must not compile.

defineMixin({
  name: "badEscape",
  // @ts-expect-error sessionStateType without sessionStateSchema is forbidden
  sessionStateType: undefined as unknown as { exact: number },
});

// ── Resources forwarding ─────────────────────────────────────────────

type ResourcesShape = InferMixinResources<readonly [typeof resourcesMixin]>;
const _memoriesRef: ResourcesShape["memories"] =
  {} as ResourceRef<{ entries: string[] }>;
void _memoriesRef;

// ── Targets forwarding ───────────────────────────────────────────────

type TargetsShape = InferMixinTargets<readonly [typeof targetsMixin]>;
const _draftRef: TargetsShape["draft"] =
  {} as StateRef<{ body: string }> | undefined;
void _draftRef;

// ── Sequencer state forwarding ───────────────────────────────────────

type SequencerShape = InferMixinSequencerState<
  readonly [typeof sequencerMixin]
>;
const _step: SequencerShape["step"] = 0;

// ── Own-state forwarding (FIX-914 PR2) ────────────────────────────────

type OwnStateShape = InferMixinOwnState<readonly [typeof ownStateMixin]>;
const _loaded: OwnStateShape["loaded"] = ["a"];

// Wrong-slot regression: a sequencer-only cap must not leak into own-state.
type SequencerOnlyOwnState = InferMixinOwnState<readonly [typeof sequencerMixin]>;
const _sequencerOnlyOwnState: SequencerOnlyOwnState = {};
void _sequencerOnlyOwnState;

// ── Suppress unused-variable warnings ────────────────────────────────

void _emptySession;
void _emptyResources;
void _emptyTargets;
void _emptySequencer;
void _emptyOwnState;
void _ticker;
void _twoTicker;
void _twoCount;
void _raw;
void _configured;
void _loaded;
void _step;
