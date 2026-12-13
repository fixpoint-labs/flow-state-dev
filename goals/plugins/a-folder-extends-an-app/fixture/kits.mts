/**
 * The fixture host's own kit, `relay`: its settings (the kit's `config`, what
 * `createAppCli` reads; `command` is `trustedOnly`) and a hooks slot filled from `hooks/*.json`
 * (`{ <point>: <label> }`), each label a block that records it ran. Its one
 * flow declares `noted` only, so a fill for `quiet` (the slot takes it, no
 * flow declares it) never runs, and a fill for any other point is not the
 * slot's. It has no UI slot: a plugin's `ui/` file has nowhere to go.
 */
import { z } from "zod";
import { defineFlow, defineHook, defineKit, handler, sequencer, slot } from "@flow-state-dev/core";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import { trustedOnly } from "@flow-state-dev/app/kit";

const noted = defineHook({ name: "relay.noted", inputSchema: z.any() });
const quiet = defineHook({ name: "relay.quiet", inputSchema: z.any() });
/** The labels of the hook fills that ran in this process. */
const ran: string[] = [];

/** A hook fill: a block that records its label when it runs. */
export const recorder = (label: string) => handler({ name: label, inputSchema: z.any(), execute: () => (ran.push(label), {}) });

/**
 * The fixture app's settings kit (`createAppCli`'s `kit`): `greeting`, and
 * `command`, which only a trusted folder may set; and `relay.hooks`, filled
 * from `hooks/*.json`, whose one flow, `relay-flow`, runs `noted` only.
 */
export const relay = defineKit({
  name: "relay",
  // `command` is a value only a trusted folder may set.
  config: z.object({ greeting: z.string().optional(), command: trustedOnly(z.string()).optional() }).strict(),
  slots: {
    hooks: slot.hooks(
      { noted, quiet },
      {
        files: "hooks/*.json",
        read: (file) =>
          Object.fromEntries(Object.entries(JSON.parse(file.text) as Record<string, string>).map(([point, label]) => [point, recorder(label)])),
      },
    ),
  },
  install: ({ slots }) => ({
    flows: [
      defineFlow({
        kind: "relay-flow",
        session: { [SESSION_HOOK_FILLS]: slots.hooks },
        actions: {
          ping: sequencer({ name: "ping", inputSchema: z.object({}).passthrough() })
            .tap(noted.block)
            .step(handler({ name: "pinged", inputSchema: z.any(), execute: () => ({ ran: [...ran] }) })),
        },
      } as never)(),
    ],
  }),
});
