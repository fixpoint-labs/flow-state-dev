import { describe, expect, it } from "vitest";
import { errorText } from "../src/helpers/error-text";

describe("errorText", () => {
  it("reads an Error's message", () => {
    expect(errorText(new TypeError("boom"))).toBe("boom");
  });

  it("stringifies any other thrown value instead of falling back", () => {
    expect(errorText("failure")).toBe("failure");
    expect(errorText(42)).toBe("42");
    expect(errorText(undefined)).toBe("undefined");
  });
});
