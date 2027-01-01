/**
 * The connectors kit: takes every connector installed, and serves what a settings page needs, which
 * is each one's connection and tools, and the user's choice for each tool.
 */
import { defineFlow, defineKit, defineView, handler, slot } from "@flow-state-dev/core";
import { z } from "zod";
import { isConnector, type Connector } from "./connector";
import { onlyHere, signInResources } from "./sign-in";
import { choosePermission, connectorResources, toolPermission } from "./permissions";

/** The flow the kit serves. */
export const CONNECTORS_FLOW = "connectors";

const one = z.object({ connector: z.string() });

const resources = { ...connectorResources, ...signInResources };

const showOf = (find: (name: string) => Connector) =>
  defineView({
    scope: "user",
    description: "One connector: whether it is connected, and what each of its tools may do.",
    block: handler({
      name: "show-connector",
      inputSchema: one,
      outputSchema: z.object({
        title: z.string(),
        status: z.enum(["no-key", "signed-out", "connecting", "connected", "failed"]),
        /** Whether the service takes a sign-in in the browser, in place of a key. */
        signsIn: z.boolean(),
        problem: z.string().nullable(),
        tools: z.array(z.object({ name: z.string(), title: z.string(), description: z.string(), readOnly: z.boolean(), permission: toolPermission })),
      }),
      resources,
      execute: ({ connector }, ctx) => {
        const found = find(connector);
        return { title: found.title, ...found.look(ctx) };
      },
    }),
  });
/** What the flow's `show` view is, for a page's ref (a type import). */
export type ConnectorView = ReturnType<typeof showOf>;

function connectorsFlow(connectors: Readonly<Record<string, Connector>>, address: string | undefined) {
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
    resources,
    execute: async ({ connector }, ctx) => ({ problem: (await find(connector).connect(ctx)) ?? null }),
  });
  const signInTo = (name: string) => {
    const { title, signIn } = find(name);
    if (signIn === undefined) throw new Error(`${title} takes no sign-in.`);
    return signIn;
  };
  const startSignIn = handler({
    name: "start-connector-sign-in",
    inputSchema: one.extend({ returnTo: z.string().url().max(2_000) }),
    outputSchema: z.object({ page: z.string() }),
    resources,
    execute: async ({ connector, returnTo }, ctx) => {
      const { start } = signInTo(connector);
      onlyHere(returnTo, address);
      return { page: await start(ctx, returnTo) };
    },
  });
  // The code stays in this request's record. It is worth nothing there: it works once, and only with the verifier kept on the server.
  const finishSignIn = handler({
    name: "finish-connector-sign-in",
    inputSchema: one.extend({ state: z.string().max(500), code: z.string().max(4_000), issuer: z.string().max(2_000).optional() }),
    outputSchema: z.object({ signedIn: z.boolean() }),
    resources,
    execute: async ({ connector, ...answer }, ctx) => {
      await signInTo(connector).finish(ctx, answer);
      return { signedIn: true };
    },
  });
  const signOut = handler({
    name: "sign-out-of-connector",
    inputSchema: one,
    outputSchema: z.object({ signedIn: z.boolean() }),
    resources,
    execute: async ({ connector }, ctx) => {
      await signInTo(connector).end(ctx);
      return { signedIn: false };
    },
  });
  return defineFlow({
    kind: CONNECTORS_FLOW,
    actions: {
      setPermission: { inputSchema: setPermission.inputSchema, block: setPermission },
      connect: { inputSchema: connect.inputSchema, block: connect },
      startSignIn: { inputSchema: startSignIn.inputSchema, block: startSignIn },
      finishSignIn: { inputSchema: finishSignIn.inputSchema, block: finishSignIn },
      signOut: { inputSchema: signOut.inputSchema, block: signOut },
    },
    views: { show: showOf(find) },
  })({ id: CONNECTORS_FLOW });
}

const configSchema = z
  .object({
    /** The app's own address, where a browser signing in to a service may be sent back to. An address on this machine needs no setting. */
    address: z.string().url().optional(),
  })
  .strict();

/** The connectors kit. A plugin's kit fills its slot with what `defineConnector` returned, under the connector's own name. */
export const connectors = defineKit({
  name: "connectors",
  config: configSchema,
  slots: {
    /** The connectors installed, each under its own name. */
    connectors: slot.keyed(z.custom<Connector>(isConnector, { message: "a connector is what `defineConnector` returns" })),
  },
  install: ({ config, slots }) => {
    for (const [key, { name }] of Object.entries(slots.connectors)) {
      if (key !== name) throw new Error(`connectors: "${name}" is filled under "${key}". Fill it under its own name.`);
    }
    return { flows: [connectorsFlow(slots.connectors, config.address)] };
  },
});
