/**
 * The constant-time compare every secret and signature check runs. Its job
 * is to take the same time whatever the caller sent: the byte compare must
 * always run over the expected value's length. Sized to the longer input, a
 * caller sending ever-longer strings changes the work done and can recover
 * the expected token's length.
 */
import { describe, expect, it, vi } from "vitest";

const compared: number[] = [];
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    timingSafeEqual: (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
      compared.push(a.byteLength, b.byteLength);
      return actual.timingSafeEqual(a, b);
    }
  };
});

const { constantTimeStringEqual } = await import("../../src/transports/auth/constant-time");

const EXPECTED = "expected-token";

describe("constantTimeStringEqual", () => {
  it("matches only the expected value", () => {
    expect(constantTimeStringEqual(EXPECTED, EXPECTED)).toBe(true);
    expect(constantTimeStringEqual("expected-tokeN", EXPECTED)).toBe(false);
    expect(constantTimeStringEqual("expected-tok", EXPECTED)).toBe(false);
    expect(constantTimeStringEqual(`${EXPECTED}-and-more`, EXPECTED)).toBe(false);
    expect(constantTimeStringEqual(EXPECTED.slice(0, -1) + "\0", EXPECTED)).toBe(false);
    expect(constantTimeStringEqual("", EXPECTED)).toBe(false);
  });

  it("compares over the expected value's length, whatever length the caller sent", () => {
    for (const provided of ["", "x", EXPECTED, "x".repeat(EXPECTED.length * 10)]) {
      compared.length = 0;
      constantTimeStringEqual(provided, EXPECTED);
      expect(compared).toEqual([EXPECTED.length, EXPECTED.length]);
    }
  });
});
