/**
 * The shared sign-in's pure parts: where a sign-in may send the browser on to, and whose failed
 * attempts count together. Its routes, cookie and lockout are tested through the two servers that
 * put it in front: `apps/super-app/proxy.test.mjs` (with a user name) and Teammates'
 * `gateway.test.ts` (password only, and behind a proxy on the same machine).
 */
import { describe, expect, it } from "vitest";
import { addressKey, safeNext } from "../src/sign-in";

describe("where sign-in sends you", () => {
  it("only to a path on this server", () => {
    expect(safeNext("/lab/inbox")).toBe("/lab/inbox");
    expect(safeNext("/lab/tasks?by=worker#top")).toBe("/lab/tasks?by=worker#top");
    expect(safeNext("/shift-manager/tasks/b%2F1/T-1/diff")).toBe("/shift-manager/tasks/b%2F1/T-1/diff");
    const bad = ["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "/a/..//evil.example", "/./%2e%2e//evil.example", "/sign-in?next=/x", undefined, 42];
    for (const value of bad) expect(safeNext(value), JSON.stringify(value)).toBe("/");
  });
});

describe("whose attempts count together", () => {
  it("groups an IPv6 network's addresses and unwraps IPv4-mapped ones", () => {
    expect(addressKey("2001:db8:1:2:aaaa::1")).toBe(addressKey("2001:0db8:0001:0002:ffff:1:2:3"));
    expect(addressKey("2001:db8:1:2::1")).not.toBe(addressKey("2001:db8:1:3::1"));
    expect(addressKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(addressKey("203.0.113.9")).not.toBe(addressKey("203.0.113.10"));
  });
});
