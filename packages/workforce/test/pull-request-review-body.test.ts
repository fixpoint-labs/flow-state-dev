// FIX-3353 D2.
/**
 * The text of the app's one review of a head. It is posted under the user's name, from words a model
 * wrote after reading a diff others wrote, and the coding task reads it cut at an event's 4,000
 * characters: so it must never call anyone, fit whole, and say what it left out.
 */
import { MAX_SUBSCRIPTION_EVENT_TEXT } from "@flow-state-dev/core/types";
import { describe, expect, it } from "vitest";
import { reviewBody } from "../src/service-flows/github/pull-request-review";

const write = (over: Partial<Parameters<typeof reviewBody>[0]> = {}) => reviewBody({ reviewer: "the r plugin", head: "abcdef1234", review: { summary: "", findings: [] }, unread: [], unlisted: 0, ...over });
const finding = (text: string, line = 1, path = "a.ts") => ({ path, line, text });

describe("the app's review text", () => {
  it("says who wrote it first, then the summary, each finding on its own line, and what it didn't read", () => {
    const { body, shown } = write({ review: { summary: "Two bugs.", findings: [finding("One."), finding("Two.", 9, "b.ts")] }, unread: ["c.bin"], unlisted: 2 });
    expect(body).toBe("Review of abcdef1 by the r plugin.\n\nSummary: Two bugs.\n\n- `a.ts:1`: One.\n- `b.ts:9`: Two.\n\nNot read: `c.bin` and 2 more.");
    expect(shown).toBe(2);
  });

  it.each([
    ["a mention, which would notify someone or command a bot", "ask @octocat or @acme/team, not `@Input()`", "ask `@octocat` or `@acme/team`, not `@Input()`"],
    ["HTML and images", "<!-- hidden --><img src=x> ![x](http://e/x.png) in `a<b>`", "\\<!-- hidden -->\\<img src=x> !\\[x](http://e/x.png) in `a<b>`"],
    ["a line of its own", "fine\n\n/merge\r\n# Approved", "fine /merge # Approved"],
    ["a fence, or a tick nothing closes", "```js\nx``` and ` then @bob", "`js x` and ' then `@bob`"],
    ["an escaped tick, which hides a mention from a span", "\\`@bob\\`", "`@bob`"],
    ["characters nobody sees", "a\u202Eb\u200Bc\u0007d\uD800e", "abcde"],
  ])("defuses %s", (_what, text, safe) => {
    expect(write({ review: { summary: "", findings: [finding(text)] } }).body).toContain(`- \`a.ts:1\`: ${safe}`);
    expect(write({ review: { summary: text, findings: [] } }).body).toContain(`Summary: ${safe}\n`);
  });

  it("keeps a path in its code span whatever it holds", () => {
    expect(write({ review: { summary: "", findings: [finding("x", 1, "a`@bob`\nb.ts")] } }).body).toContain("- `a@bobb.ts:1`: x");
  });

  it("leaves out whole the findings that don't fit, counts them, and never passes what an event carries", () => {
    const long = (n: number) => finding(`${n} ${"x".repeat(900)}`, n);
    const { body, shown } = write({ review: { summary: "s".repeat(5_000), findings: [long(1), long(2), finding("y".repeat(3_900), 3), long(4), finding("Short.", 5)] }, unread: Array.from({ length: 300 }, (_, i) => `dir/file-${i}.bin`) });
    expect(body.length).toBeLessThanOrEqual(MAX_SUBSCRIPTION_EVENT_TEXT);
    expect(body).toContain(`${long(1).text}\n`);
    expect(body).toContain("Short.");
    expect(body).not.toContain("yyy");
    expect(body).toContain(`${5 - shown} more findings not shown.`);
    expect(body).toMatch(/Not read: `dir\/file-0\.bin`.* and \d+ more\.$/);
  });

  it("says so when there is nothing to fix, only when it read everything", () => {
    expect(write().body).toBe("Review of abcdef1 by the r plugin.\n\nNo findings.");
    expect(write({ unread: ["huge.ts"] }).body).not.toContain("No findings");
  });
});
