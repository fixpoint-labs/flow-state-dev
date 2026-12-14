// @vitest-environment happy-dom
// FIX-3227: the page's half of the start secret. It is read from the address `start` opened, kept for
// the tab's session only (never localStorage), taken off the visible address, and sent on the admin
// flows' requests through the one client every admin hook shares, and on no other request.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_ADMIN_KEYS_PATH, APP_PLUGIN_UPLOAD_PATH, APP_START_SECRET_HEADER, APP_START_SECRET_PARAM } from "../src/admin/contract";
import { withStartSecret } from "../src/react/start-secret";

/** A fetch that records the secret header each request carried. */
function recording() {
  const sent: Array<{ path: string; secret: string | null }> = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
    sent.push({ path: url.origin === window.location.origin ? url.pathname : url.href, secret: new Headers(init?.headers).get(APP_START_SECRET_HEADER) });
    return new Response("{}");
  };
  return { sent, fetcher };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("the page's start secret", () => {
  it("is read from the address, kept for the session, never in localStorage, and taken off the address bar", () => {
    window.history.replaceState(null, "", `/settings?tab=plugins&${APP_START_SECRET_PARAM}=s3cr3t#top`);
    withStartSecret(recording().fetcher);
    expect(window.location.search).toBe("?tab=plugins");
    expect(window.location.hash).toBe("#top");
    expect(JSON.stringify({ ...window.sessionStorage })).toContain("s3cr3t");
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("s3cr3t");
  });

  it("is sent on the admin flows' requests and routes, and on no other", async () => {
    window.history.replaceState(null, "", `/?${APP_START_SECRET_PARAM}=s3cr3t`);
    const { sent, fetcher } = recording();
    const send = withStartSecret(fetcher);
    await send("/api/flows/app-admin-guarded/s1/actions/restart", { method: "POST" });
    await send(`${APP_PLUGIN_UPLOAD_PATH}?name=p.fsd-plugin.tgz`, { method: "POST", headers: { "content-type": "application/octet-stream" } });
    await send(APP_ADMIN_KEYS_PATH, { method: "POST" });
    await send("/api/flows/teammates/s1/actions/send", { method: "POST" });
    await send("https://elsewhere.example/api/flows/app-admin-guarded/s1/actions/restart", { method: "POST" });
    expect(sent.map(({ secret }) => secret)).toEqual(["s3cr3t", "s3cr3t", "s3cr3t", null, null]);
  });

  it("survives a reload of the tab: the address no longer carries it, the session does", async () => {
    window.history.replaceState(null, "", `/?${APP_START_SECRET_PARAM}=s3cr3t`);
    withStartSecret(recording().fetcher);
    // The reloaded page: a fresh client, an address without the secret.
    const { sent, fetcher } = recording();
    await withStartSecret(fetcher)("/api/flows/app-admin-guarded/s1/actions/restart", { method: "POST" });
    expect(sent[0]!.secret).toBe("s3cr3t");
  });

  it("sends nothing when the page was opened without one", async () => {
    const { sent, fetcher } = recording();
    await withStartSecret(fetcher)("/api/flows/app-admin-guarded/s1/actions/restart", { method: "POST" });
    expect(sent[0]!.secret).toBeNull();
  });
});
