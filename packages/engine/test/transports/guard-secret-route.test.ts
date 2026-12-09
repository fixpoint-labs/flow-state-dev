/**
 * `guardSecretRoute`: the one guard for an adapter route that writes a secret. It refuses another
 * site's request, a caller the host doesn't sign in (with the host's own 4xx, not a server error),
 * and a body that isn't JSON, in that order, and hands back the caller otherwise.
 */
import { describe, expect, it } from "vitest";
import { guardSecretRoute } from "../../src/host";
import { PrincipalResolutionError } from "../../src/transports";

const GUARD = { source: "test-keys", envelope: { flowKind: "f", action: "setKeys", input: {} }, crossSite: "Not from another site.", jsonBody: "Send JSON." };
const signedIn = { resolvePrincipal: async () => ({ userId: "sam", orgId: "acme" }) as never };
const post = (headers: Record<string, string> = {}) => new Request("http://localhost/api/flows/keys", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" });

describe("guardSecretRoute", () => {
  it("hands back the signed-in caller of a JSON write from the same site", async () => {
    expect(await guardSecretRoute(signedIn, post(), GUARD)).toEqual({ userId: "sam", orgId: "acme" });
  });

  it("refuses another site before asking who the caller is", async () => {
    let asked = false;
    const host = { resolvePrincipal: async () => ((asked = true), { userId: "sam" }) as never };
    const refused = (await guardSecretRoute(host, post({ "sec-fetch-site": "cross-site" }), GUARD)) as Response;
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "cross-site", message: "Not from another site." });
    expect(asked).toBe(false);
  });

  // A signed-out caller on a network bind is refused with the host's status, as the router refuses it.
  it("answers a caller the host refuses with the refusal's status, not a server error", async () => {
    const host = { resolvePrincipal: async () => Promise.reject(new PrincipalResolutionError("Sign in first.", { status: 401 })) };
    const refused = (await guardSecretRoute(host, post(), GUARD)) as Response;
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: "unauthorized", message: "Sign in first." });
  });

  it("lets a host that can't sign anyone in stay a server error", async () => {
    const host = { resolvePrincipal: async () => Promise.reject(new PrincipalResolutionError("No resolver.", { status: 500 })) };
    await expect(guardSecretRoute(host, post(), GUARD)).rejects.toThrow("No resolver.");
  });

  it("refuses a body that isn't JSON, and checks no body when the route reads none", async () => {
    const refused = (await guardSecretRoute(signedIn, post({ "content-type": "text/plain" }), GUARD)) as Response;
    expect(refused.status).toBe(415);
    expect(await refused.json()).toEqual({ error: "unsupported-media-type", message: "Send JSON." });
    const { jsonBody: _, ...clear } = GUARD;
    expect(await guardSecretRoute(signedIn, post({ "content-type": "text/plain" }), clear)).toEqual({ userId: "sam", orgId: "acme" });
  });
});
