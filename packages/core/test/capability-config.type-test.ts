/**
 * Type-level tests for open config on capabilities (FIX-915).
 *
 * These validate that:
 * - `.with()` accepts a well-typed config value and rejects a mistyped one.
 * - The config half of `.with()` is `z.input` (a `.default()` field is optional
 *   at the call site) while the resolver's `config` param is `z.output` (that
 *   field is present/required).
 * - The config argument shape is preserved across chained `.with()` calls.
 * - The `sessionStateType` escape-hatch survives `.with().with()`.
 * - A config key on a config-less capability is a compile error.
 */
import { z } from "zod";
import { defineCapability } from "../src/capability/define-capability";
import type { InferCapabilitySessionState } from "../src/capability/types";

// ── A capability with a defaulted config field ───────────────────────

const banner = defineCapability({
  name: "banner",
  config: {
    schema: z.object({ note: z.string(), loud: z.boolean().default(false) }),
    resolve: (cfg) => {
      // Resolver sees z.output: `loud` is present as `boolean`, not optional.
      const loud: boolean = cfg.loud;
      void loud;
      return { context: [cfg.note] };
    },
  },
});

// ── .with() config is z.input (defaulted field optional) ─────────────

banner.with({ note: "x" }); // ok — `loud` optional at the call site
banner.with({ note: "x", loud: true }); // ok

// @ts-expect-error - `note` is required
banner.with({ loud: true });

// @ts-expect-error - `note` must be a string
banner.with({ note: 123 });

// ── Argument shape preserved across chained .with() ──────────────────

banner.with({ note: "x" }).with({ note: "y" }); // ok after chaining

// @ts-expect-error - `note` still required after chaining
banner.with({ note: "x" }).with({ loud: true });

// ── Escape-hatch carrier survives .with().with() ─────────────────────

const escaped = defineCapability({
  name: "escaped",
  sessionStateSchema: z.record(z.string(), z.any()),
  // The inferred type from z.record is too loose; assert the exact ctx shape.
  sessionStateType: {} as { exact: string },
  config: {
    schema: z.object({ n: z.string() }),
    resolve: () => ({}),
  },
});

const chained = escaped.with({ n: "x" }).with({ n: "y" });
type ChainedSessionState = InferCapabilitySessionState<readonly [typeof chained]>;

// The escape-hatch type survives the chain — resolves to `{ exact: string }`.
const _survives: ChainedSessionState = { exact: "hello" };
void _survives;

// @ts-expect-error - the escape-hatch shape is preserved (a number is wrong)
const _wrong: ChainedSessionState = { exact: 123 };
void _wrong;

// ── A config key on a config-less capability is a compile error ──────

const noConfig = defineCapability({ name: "noconfig", presets: { extra: {} } });

noConfig.with({ extra: true }); // ok — a preset key

// @ts-expect-error - the capability declares no config, so a non-preset key is refused
noConfig.with({ anything: true });

// ── Schemaless config types the argument from the resolver param ─────

const schemaless = defineCapability({
  name: "schemaless",
  config: { resolve: (cfg: { id: string }) => ({ context: [cfg.id] }) },
});

schemaless.with({ id: "a" }); // ok

// @ts-expect-error - `id` must be a string
schemaless.with({ id: 1 });

// ── Presets-only .with() needs config on the ref already ─────────────

const shouting = defineCapability({
  name: "shouting",
  presets: { shout: {}, default: [] },
  config: {
    schema: z.object({ note: z.string() }),
    resolve: (cfg) => ({ context: [cfg.note] }),
  },
});

// @ts-expect-error - unconfigured, and the config's `note` is required
shouting.with({ shout: true });

// ok — the ref already carries config, so a bag of preset keys alone is enough
shouting.with({ note: "x" }).with({ shout: true });
shouting.with({ note: "x", shout: false }).with({ shout: true }).with({ shout: false });

// @ts-expect-error - a partial config still has to be whole: it replaces the receiver's
shouting.with({ note: "x" }).with({ shout: true, note: 1 });

// @ts-expect-error - an unknown preset key is still refused on a configured ref
shouting.with({ note: "x" }).with({ whisper: true });
