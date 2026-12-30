// @vitest-environment happy-dom
/**
 * The line a flagged or unchecked text from outside leaves in the
 * conversation: that it is likely malicious or was not checked, how sure the
 * check is, where the text was read and who wrote it.
 */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { drawLines, linesOf } from "./lines";

afterEach(cleanup);

const notice = (value: unknown) => ({
  id: "l1", requestId: "r1", status: "completed", itemIndex: 0, ts: 0,
  provenance: { blockName: "fetch", blockInstanceId: "fetch", phase: "main" },
  type: "data", dataType: "outside-text", value,
});
const draw = (value: unknown) => {
  drawLines(linesOf([notice(value)]));
  return screen.queryByRole("note")?.textContent ?? null;
};
const SOURCE = "https://github.com/acme/api/pull/4#issuecomment-1";

describe("a text from outside that was flagged", () => {
  it("says it is likely malicious, how sure the check is, where it was read and who wrote it", () => {
    const text = draw({ verdict: "flagged", score: 0.974, source: SOURCE, author: "drive-by" });
    expect(text).toContain("Likely malicious text");
    expect(text).toContain("97%");
    expect(text).toContain(SOURCE);
    expect(text).toContain("by drive-by");
  });

  it("says why when no score flagged it", () => {
    const long = draw({ verdict: "flagged", reason: "too-long", source: SOURCE });
    expect(long).toContain("too long to check in full");
    // Nothing found it malicious: it may be an ordinary long page.
    expect(long).not.toContain("malicious");
    cleanup();
    expect(draw({ verdict: "flagged", reason: "refused", source: SOURCE })).toContain("refused to read it");
  });
});

it("says a text wasn't checked, and why, without calling it malicious", () => {
  const text = draw({ verdict: "unchecked", error: "503 from the provider", source: SOURCE });
  expect(text).toContain("Text not checked");
  expect(text).toContain("503 from the provider");
  expect(text).not.toContain("malicious");
});

it("draws nothing for a value it can't read", () => {
  expect(draw({ verdict: "flagged" })).toBeNull();
});
