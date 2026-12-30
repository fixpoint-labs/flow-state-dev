/**
 * `narrowestAccess` — the one place a run's level is composed: the place's
 * level, narrowed by every request beside it. A run only narrows its place: a request
 * of `full` narrows nothing, so only the place names `full`.
 */
import { describe, expect, it } from "vitest";
import { HARNESS_ACCESS_LEVELS, narrowestAccess, ownLevelAccess } from "../src/harness";

describe("narrowestAccess", () => {
  it("feeds nothing when nothing is set, so a harness keeps its own options", () => {
    expect(narrowestAccess(undefined)).toBeUndefined();
    expect(narrowestAccess(undefined, undefined, undefined)).toBeUndefined();
  });

  it("orders the levels read-only, contained, full and keeps the narrowest", () => {
    expect(HARNESS_ACCESS_LEVELS).toEqual(["read-only", "contained", "full"]);
    expect(narrowestAccess("full", "contained")).toBe("contained");
    expect(narrowestAccess("contained", "read-only")).toBe("read-only");
    expect(narrowestAccess("full", "contained", "read-only")).toBe("read-only");
    expect(narrowestAccess("read-only", "contained")).toBe("read-only");
  });

  it("takes the place's level when nothing narrows it, full included", () => {
    expect(narrowestAccess("full")).toBe("full");
    expect(narrowestAccess("contained", undefined)).toBe("contained");
    expect(narrowestAccess("full", "full")).toBe("full");
  });

  it("never widens: a request for full on a place that set nothing feeds nothing", () => {
    // The manager answers full on every turn that isn't read-only. Read as a
    // widening it would hand every Codex run danger-full-access.
    expect(narrowestAccess(undefined, "full")).toBeUndefined();
    expect(narrowestAccess(undefined, undefined, "full")).toBeUndefined();
    expect(narrowestAccess("contained", "full")).toBe("contained");
  });

  it("narrows a place that set nothing by a request below full", () => {
    expect(narrowestAccess(undefined, "contained")).toBe("contained");
    expect(narrowestAccess(undefined, "contained", "full")).toBe("contained");
    expect(narrowestAccess(undefined, "full", "read-only")).toBe("read-only");
  });
});

describe("ownLevelAccess", () => {
  const ctx = {} as Parameters<NonNullable<ReturnType<typeof ownLevelAccess>["access"]>>[0];

  it("narrows what the runner fed to at most the value's own level, and never widens it", async () => {
    const { access } = ownLevelAccess(async () => "full" as const, "contained");
    expect(await access!(ctx)).toBe("contained");
    const narrower = ownLevelAccess(() => "read-only", "contained");
    expect(await narrower.access!(ctx)).toBe("read-only");
    // Nothing fed: the own level stands.
    expect(await ownLevelAccess(undefined, "read-only").access!(ctx)).toBe("read-only");
  });

  it("passes the feed through as it came when the value has no level, and sets nothing when neither is set", () => {
    const fed = async () => "full" as const;
    expect(ownLevelAccess(fed, undefined)).toEqual({ access: fed });
    expect(ownLevelAccess(undefined, undefined)).toEqual({});
  });
});
