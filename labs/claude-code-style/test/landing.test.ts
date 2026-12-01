/**
 * The thread's pure read of a landing: the verdict an accept sends. A plain accept sends no `land`,
 * so a review that can't land reads as it always did. Where an accepted run's work went is the coding
 * board view's, read by harness-manager's one reader.
 */
import { describe, expect, it } from "vitest";
import { acceptOf } from "../src/lib/review-stop";

describe("acceptOf", () => {
  it("is a plain accept without a land", () => {
    expect(acceptOf()).toStrictEqual({ verdict: "accepted" });
  });

  it("names the land the accept takes", () => {
    expect(acceptOf("pull-request")).toStrictEqual({ verdict: "accepted", land: "pull-request" });
    expect(acceptOf("merge")).toStrictEqual({ verdict: "accepted", land: "merge" });
  });
});
