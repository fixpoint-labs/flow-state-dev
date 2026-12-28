// FIX-3353 D2.
/**
 * The text of the app's one review of a head. It is posted under the user's name, from words a model
 * wrote after reading a diff others wrote, and the coding task reads it cut at an event's 4,000
 * characters: so it must never call anyone, fit whole, and say what it left out.
 */
import { MAX_SUBSCRIPTION_EVENT_TEXT } from "@flow-state-dev/core/types";
import { describe, expect, it } from "vitest";
import { reviewBody } from "../src/service-flows/github/pull-request-review";

type Review = Parameters<typeof reviewBody>[0]["said"][number]["review"];
const write = ({ review = { summary: "", findings: [] }, unread = [], unlisted = 0 }: { review?: Review; unread?: string[]; unlisted?: number } = {}) =>
  reviewBody({ head: "abcdef1234", reviewers: ["the r plugin"], said: [{ reviewer: "the r plugin", review }], unread, unlisted });
/** One review by several reviewers, by what each said. */
const together = (said: Record<string, Review>) => reviewBody({ head: "abcdef1234", reviewers: Object.keys(said), said: Object.entries(said).map(([reviewer, review]) => ({ reviewer, review })), unread: [], unlisted: 0 });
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

  it("says whose each summary and finding is with several reviewers, and keeps both of two on one line", () => {
    const { body, shown } = together({
      "the bugs plugin": { summary: "One bug.", findings: [finding("Wrong total."), finding("Off by one.", 2)] },
      "the security plugin": { summary: "One hole.", findings: [finding("Unchecked input.")] },
      "the quiet plugin": { summary: "", findings: [] },
    });
    expect(body).toBe(
      "Review of abcdef1 by the bugs plugin, the security plugin and the quiet plugin.\n\nSummary by the bugs plugin: One bug.\n\nSummary by the security plugin: One hole.\n\n" +
        "- `a.ts:1` (the bugs plugin): Wrong total.\n- `a.ts:1` (the security plugin): Unchecked input.\n- `a.ts:2` (the bugs plugin): Off by one.",
    );
    expect(shown).toBe(3);
  });

  it("never lets a reviewer with many findings, or a long summary, crowd out another", () => {
    const { body, shown } = together({
      loud: { summary: "l".repeat(5_000), findings: Array.from({ length: 50 }, (_, i) => finding("x".repeat(300), i + 1)) },
      quiet: { summary: "q".repeat(5_000), findings: [finding("Leaks the key.", 7, "b.ts")] },
    });
    expect(body.length).toBeLessThanOrEqual(MAX_SUBSCRIPTION_EVENT_TEXT);
    expect(body).toContain("- `b.ts:7` (quiet): Leaks the key.");
    expect(body.match(/l{50,}/)![0].length).toBe(body.match(/q{50,}/)![0].length);
    expect(body).toContain(`${51 - shown} more findings not shown.`);
  });

  it("says so when there is nothing to fix, only when it read everything", () => {
    expect(write().body).toBe("Review of abcdef1 by the r plugin.\n\nNo findings.");
    expect(write({ unread: ["huge.ts"] }).body).not.toContain("No findings");
  });
});
