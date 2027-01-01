/**
 * Signing in to a connector's service in the browser (MCP's OAuth): what one user holds for each
 * service, and the provider the MCP client asks for it. The app registers itself with the service,
 * so there is no key to make. What is held never leaves the server.
 */
import { randomUUID } from "node:crypto";
import type { OAuthClientInformation, OAuthClientProvider, OAuthTokens } from "@ai-sdk/mcp";
import { defineResource } from "@flow-state-dev/core";
import { readCommitted, retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { publicHostFetch } from "@flow-state-dev/workspace/internal";
import { z } from "zod";
import type { WithResources } from "./permissions";

/** The app as a service registered it, for `returnTo` alone: another address is another registration. */
interface Registration {
  readonly client: OAuthClientInformation;
  readonly returnTo: string;
}
/** What a user holds for one service. */
interface SignIn {
  /** What the tokens were given to. Kept after a sign-out, for the next sign-in. */
  readonly registration?: Registration;
  readonly tokens?: OAuthTokens;
  /** Another for each time the user signs in. Gone once they sign out. */
  readonly id?: string;
  /** A sign-in that was started and hasn't come back yet. What is held stays as it is until it does. */
  readonly pending?: Registration & { readonly state: string; readonly verifier: string; readonly at: number };
}

const stateSchema = z.object({
  /** By connector. */
  services: z.record(z.string(), z.custom<SignIn>((value) => typeof value === "object" && value !== null)).default({}),
});
type Held = z.infer<typeof stateSchema>;

export const signInResources = {
  connectorSignIns: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: { services: {} }, secret: ["services"] }),
} as const;

const refOf = (ctx: WithResources) => (ctx.resources as { connectorSignIns: { readonly state: Held } }).connectorSignIns;
const of = ({ services }: Held, connector: string): SignIn => (Object.hasOwn(services, connector) ? services[connector]! : {});

/** Whether the user is signed in, as this request first read it. */
export const isSignedIn = (ctx: WithResources, connector: string) => of(refOf(ctx).state, connector).tokens !== undefined;

/** How long a sign-in that was started may take to come back. */
const MOST_MS = 15 * 60_000;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** An address a browser may be sent to with a sign-in: https, or this machine. */
function webAddress(address: string | URL): URL {
  const url = new URL(address);
  if (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname))) return url;
  throw new Error("A sign-in needs https, or an address on this machine.");
}

/**
 * Refuses to have a service send a sign-in's code anywhere but to this app: `address`, which whoever runs it sets, or this
 * machine. To any other address, a user could start a sign-in, have someone else say yes to it, and take their code.
 */
export function onlyHere(returnTo: string, address: string | undefined): void {
  const { origin, hostname } = webAddress(returnTo);
  if (LOOPBACK.has(hostname) || (address !== undefined && origin === new URL(address).origin)) return;
  throw new Error(`A sign-in can't come back to ${origin} until whoever runs this app sets that as its address.`);
}

/** One user's sign-in to one service. `ctx` is the request at work: `at` moves it on. */
export function signInOf(connector: string, title: string, serverUrl: string) {
  let ctx: WithResources;
  const read = async () => of((await readCommitted(refOf(ctx) as never, (now) => now as Held)) ?? refOf(ctx).state, connector);
  const change = (next: (now: SignIn) => SignIn) =>
    retryOnConflict(() => updateStateWith(refOf(ctx) as never, (now) => ({ state: { services: { ...(now as Held).services, [connector]: next(of(now as Held, connector)) } } as never, result: undefined })));

  // The service names the addresses to sign in at, maybe on other hosts. Only its own, which the connector's author chose, may be a private one.
  const service = new URL(serverUrl).origin;
  const fetch: typeof globalThis.fetch = (input, init) => (new URL(input instanceof Request ? input.url : input).origin === service ? globalThis.fetch(input, init) : publicHostFetch(input, init));

  const basis = (returnTo: string) => ({
    redirectUrl: returnTo,
    clientMetadata: { client_name: "Flow State", redirect_uris: [returnTo], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
  });

  /** The one sign-in the client below works with: the first it finds. What it still does once that is over changes nothing. */
  let mine: string | undefined;
  const isMine = ({ id }: SignIn) => id !== undefined && id === (mine ??= id);
  const changeMine = (next: (now: SignIn) => SignIn) => change((now) => (isMine(now) ? next(now) : now));

  /** What the MCP client connects with. It renews what is held, and never starts a sign-in: only the user does. */
  const held: OAuthClientProvider = {
    ...basis(serverUrl),
    tokens: async () => {
      const now = await read();
      return isMine(now) ? now.tokens : undefined;
    },
    saveTokens: async (tokens) => void (await changeMine((now) => ({ ...now, tokens }))),
    clientInformation: async () => {
      const now = await read();
      const { registration } = now;
      if (registration === undefined || !isMine(now)) throw new Error(`Unauthorized: not signed in to ${title}.`);
      return registration.client;
    },
    isClientInformationDynamicallyRegistered: () => true,
    saveClientInformation: () => {},
    invalidateCredentials: async (what, context) =>
      void (await changeMine((now) => {
        if (what === "verifier") return now;
        // Another request may have renewed the tokens since.
        if (context !== undefined && now.tokens?.access_token !== context.tokens.access_token) return now;
        return { ...now, tokens: undefined, ...(what === "tokens" ? {} : { registration: undefined }) };
      })),
    saveCodeVerifier: () => {},
    codeVerifier: () => "",
    // The service refused what is held. Tokens that can't be renewed are over; a renewal that only failed to get through isn't.
    redirectToAuthorization: async () => void (await changeMine((now) => (now.tokens?.refresh_token === undefined ? { ...now, tokens: undefined } : now))),
  };

  /**
   * What to ask for, when the service gives a refresh token only to who asks for `offline_access`: what it wants anyway, and
   * that. Without it such a sign-in is over with its first token, often in an hour. The MCP client asks for it nowhere, and
   * reads what the service offers only on its way to a sign-in: so this goes that way, and turns back before it registers.
   */
  const scopeToRenew = async (returnTo: string): Promise<string | undefined> => {
    let wanted: string[] = [];
    let offered: string[] = [];
    const reading: typeof fetch = async (input, init) => {
      const answer = await fetch(input, init);
      const said = (await answer.clone().json().catch(() => undefined)) as { scopes_supported?: string[]; authorization_endpoint?: unknown } | undefined;
      if (Array.isArray(said?.scopes_supported)) said.authorization_endpoint === undefined ? (wanted = said.scopes_supported) : (offered = said.scopes_supported);
      return answer;
    };
    const turnBack = new Error("Only reading what the service offers.");
    const nothing = () => {};
    const { auth } = await import("@ai-sdk/mcp");
    await auth(
      { ...basis(returnTo), tokens: () => undefined, saveTokens: nothing, clientInformation: () => Promise.reject(turnBack), codeVerifier: () => "", saveCodeVerifier: nothing, redirectToAuthorization: nothing },
      { serverUrl, fetchFn: reading },
    ).catch(nothing); // What is wrong with the service, the sign-in itself says.
    return offered.includes("offline_access") ? [...new Set([...wanted, "offline_access"])].join(" ") : undefined;
  };

  return {
    at: (now: WithResources) => void (ctx = now),
    held,
    fetch,
    /** The service's page to sign in on, which sends the browser back to `returnTo`. */
    start: async (returnTo: string): Promise<string> => {
      const back = webAddress(returnTo).href;
      const { registration } = await read();
      let client = registration?.returnTo === back ? registration.client : undefined;
      const scope = await scopeToRenew(back);
      let verifier = "";
      let page: string | undefined;
      const state = `${connector}.${randomUUID()}`;
      const { auth } = await import("@ai-sdk/mcp");
      await auth(
        {
          ...basis(back),
          tokens: () => undefined,
          saveTokens: () => {},
          clientInformation: () => client,
          saveClientInformation: (given) => void (client = given),
          state: () => state,
          saveCodeVerifier: (given) => void (verifier = given),
          codeVerifier: () => verifier,
          redirectToAuthorization: (url) => void (page = webAddress(url).href),
        },
        { serverUrl, fetchFn: fetch, ...(scope === undefined ? {} : { scope }) },
      );
      if (page === undefined || client === undefined) throw new Error(`${title} gave no page to sign in on.`);
      const pending = { client, returnTo: back, state, verifier, at: Date.now() };
      await change((now) => ({ ...now, pending }));
      return page;
    },
    /** What the browser came back with. @throws When it isn't the sign-in this user started, or the service refuses it. */
    finish: async ({ state, code, issuer }: { state: string; code: string; issuer?: string | undefined }): Promise<void> => {
      const { pending } = await read();
      if (pending === undefined || pending.state !== state || Date.now() - pending.at > MOST_MS) throw new Error(`This sign-in to ${title} is over. Start it again.`);
      const { client, returnTo, verifier } = pending;
      const { auth } = await import("@ai-sdk/mcp");
      await auth(
        {
          ...basis(returnTo),
          tokens: () => undefined,
          saveTokens: async (tokens) => void (await change(() => ({ id: randomUUID(), registration: { client, returnTo }, tokens }))),
          clientInformation: () => client,
          codeVerifier: () => verifier,
          saveCodeVerifier: () => {},
          storedState: () => pending.state,
          redirectToAuthorization: () => {},
        },
        { serverUrl, fetchFn: fetch, authorizationCode: code, callbackState: state, ...(issuer === undefined ? {} : { callbackIssuer: issuer }) },
      );
    },
    /** Forget what is held. The registration stays, for the next sign-in. */
    end: async () => void (await change(({ registration }) => ({ registration }))),
  };
}
export type ServiceSignIn = ReturnType<typeof signInOf>;
