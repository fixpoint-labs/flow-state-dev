/**
 * The connectors kit: takes every connector installed, and serves what a settings page needs, which
 * is each one's connection and tools, and the user's choice for each tool.
 */
import { defineFlow, defineKit, defineView, handler, slot } from "@flow-state-dev/core";
import { z } from "zod";
import { isConnector, type Connector } from "./connector";
import { choosePermission, connectorResources, toolPermission } from "./permissions";

/** The flow the kit serves. */
export const CONNECTORS_FLOW = "connectors";

const one = z.object({ connector: z.string() });

const showOf = (find: (name: string) => Connector) =>
  defineView({
    scope: "user",
    description: "One connector: whether it is connected, and what each of its tools may do.",
    block: handler({
      name: "show-connector",
      inputSchema: one,
      outputSchema: z.object({
        title: z.string(),
        status: z.enum(["no-key", "connecting", "connected", "failed"]),
        problem: z.string().nullable(),
        tools: z.array(z.object({ name: z.string(), title: z.string(), description: z.string(), readOnly: z.boolean(), permission: toolPermission })),
      }),
      resources: connectorResources,
      execute: ({ connector }, ctx) => {
        const found = find(connector);
        return { title: found.title, ...found.look(ctx) };
      },
    }),
  });
/** What the flow's `show` view is, for a page's ref (a type import). */
export type ConnectorView = ReturnType<typeof showOf>;

function connectorsFlow(connectors: Readonly<Record<string, Connector>>) {
  const find = (name: string): Connector => {
    if (!Object.hasOwn(connectors, name)) throw new Error(`There is no connector "${name}".`);
    return connectors[name]!;
  };
  const setPermission = handler({
    name: "set-connector-permission",
    inputSchema: one.extend({ tool: z.string().min(1).max(200), permission: toolPermission }),
    outputSchema: z.object({ permission: toolPermission }),
    resources: connectorResources,
    execute: async ({ connector, tool, permission }, ctx) => {
      await choosePermission(ctx, find(connector).name, tool, permission);
      return { permission };
    },
  });
  const connect = handler({
    name: "connect-connector",
    inputSchema: one,
    outputSchema: z.object({ problem: z.string().nullable() }),
    execute: async ({ connector }) => ({ problem: (await find(connector).connect()) ?? null }),
  });
  return defineFlow({
    kind: CONNECTORS_FLOW,
    actions: { setPermission: { inputSchema: setPermission.inputSchema, block: setPermission }, connect: { inputSchema: connect.inputSchema, block: connect } },
    views: { show: showOf(find) },
  })({ id: CONNECTORS_FLOW });
}

/** The connectors kit. It takes no options. A plugin's kit fills its slot with what `defineConnector` returned, under the connector's own name. */
export const connectors = defineKit({
  name: "connectors",
  slots: {
    /** The connectors installed, each under its own name. */
    connectors: slot.keyed(z.custom<Connector>(isConnector, { message: "a connector is what `defineConnector` returns" })),
  },
  install: ({ slots }) => {
    for (const [key, { name }] of Object.entries(slots.connectors)) {
      if (key !== name) throw new Error(`connectors: "${name}" is filled under "${key}". Fill it under its own name.`);
    }
    return { flows: [connectorsFlow(slots.connectors)] };
  },
});
