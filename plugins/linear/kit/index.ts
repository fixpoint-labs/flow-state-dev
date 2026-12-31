/** Linear: its page, its teammate's tools, and the connection both use. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { trustedOnly } from "@flow-state-dev/app/kit";
import { defineKit, defineMixin } from "@flow-state-dev/core";
import { z } from "zod";
import { connectTo, LINEAR, type Connection } from "./connection";
import { createFlow } from "./flow";
import { resources } from "./store";
import { linearTools } from "./tools";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

/** The key goes to this address, so it is never sent in the clear, except to this computer. */
const safe = (address: string) => {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, username, password } = new URL(address);
  return username === "" && password === "" && (protocol === "https:" || (protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname)));
};

// One connection for the tools and the page, whichever the host asks for first.
const connections = new Map<string, Connection>();
const connection = (address: string) => {
  const known = connections.get(address) ?? connectTo(address);
  connections.set(address, known);
  return known;
};

export default defineKit({
  name: "linear",
  requires: [WORKSTATION, WORKFORCE],
  config: z.object({
    server: trustedOnly(z.string().describe("The address of Linear's MCP server. Your Linear key is sent there, so change it only to a server you trust.")).default(LINEAR),
  }),
  contributes: ({ config }) => {
    if (!safe(config.server)) throw new Error(`Linear: the server address must start with https://, and ${JSON.stringify(config.server)} doesn't.`);
    return {
      [WORKFORCE.slots.uses]: [defineMixin({ name: "linear", resources, presets: { tools: { tools: linearTools(connection(config.server)) }, default: ["tools"] } })],
      [WORKSTATION.slots.pages]: { linear: { title: "Linear", icon: "kanban", entry: ui("main-page.tsx") } },
    };
  },
  install: ({ config }) => ({ flows: [createFlow(connection(config.server))] }),
});
