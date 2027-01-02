/**
 * One thing in a crate, offered to mention from a flow that also holds the crate's own log, which
 * neither view declares. The goal installs it twice: as it is here, then with the log marked too.
 */
import { defineFlow, defineKit, defineResource, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";

const WORKSTATION = { kitName: "workstation", slots: { mentions: "workstation.mentions" } } as const;
const log = defineResource({ scope: "user", stateSchema: z.object({ seen: z.number() }), default: { seen: 0 } /* mark */ });
const THING = { id: "thing", title: "Crate thing", text: "It is in the crate." };

const find = defineView({
  scope: "user",
  block: handler({ name: "find", inputSchema: z.object({ words: z.string() }), outputSchema: z.array(z.object({ id: z.string(), title: z.string() })), execute: () => [{ id: THING.id, title: THING.title }] }),
});
const read = defineView({
  scope: "user",
  block: handler({ name: "read", inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ title: z.string(), text: z.string() }), execute: () => ({ title: THING.title, text: THING.text }) }),
});

export default defineKit({
  name: "crate",
  requires: [WORKSTATION],
  contributes: () => ({ [WORKSTATION.slots.mentions]: { things: { title: "Crate", page: "crate", find: "crate-things/find", read: "crate-things/read" } } }),
  install: () => ({ flows: [defineFlow({ kind: "crate-things", actions: {}, resources: { log }, views: { find, read } })({ id: "crate-things" })] }),
});
