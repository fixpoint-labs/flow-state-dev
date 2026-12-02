/**
 * The schedule tick's resolver: it answers only on the scheduled source, takes
 * `CRON_SECRET` as the scheduler, and refuses a tick without it; and
 * `ensureCronSecret`, which makes one for the process when none is set.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { PrincipalResolutionError, SCHEDULED_TRANSPORT_SOURCE } from "../../src";
import { createSchedulerPrincipalResolver, ensureCronSecret } from "../../src/internal";

afterEach(() => {
  vi.unstubAllEnvs();
});

function context(source: string, authorization?: string): PrincipalResolutionContext {
  const headers = new Headers(authorization === undefined ? {} : { authorization });
  return {
    source,
    request: new Request("http://127.0.0.1/", { headers }),
    envelope: { flowKind: "demo", action: "doThing", input: {} }
  };
}

describe("createSchedulerPrincipalResolver", () => {
  it("takes CRON_SECRET on the scheduled source as the scheduler, and leaves every other source to the next resolver", async () => {
    vi.stubEnv("CRON_SECRET", "tick-secret");
    const resolve = createSchedulerPrincipalResolver({ orgId: "org_lab" });
    await expect(Promise.resolve(resolve(context(SCHEDULED_TRANSPORT_SOURCE, "Bearer tick-secret")))).resolves.toEqual({ userId: "scheduler", orgId: "org_lab" });
    // Holding the tick's secret on another source makes no one the scheduler.
    await expect(Promise.resolve(resolve(context("http", "Bearer tick-secret")))).resolves.toBeNull();
  });

  it("refuses a scheduled call with no bearer or the wrong one", async () => {
    vi.stubEnv("CRON_SECRET", "tick-secret");
    const resolve = createSchedulerPrincipalResolver({ orgId: "org_lab" });
    await expect(Promise.resolve().then(() => resolve(context(SCHEDULED_TRANSPORT_SOURCE)))).rejects.toMatchObject({ status: 401 });
    await expect(Promise.resolve().then(() => resolve(context(SCHEDULED_TRANSPORT_SOURCE, "Bearer not-it")))).rejects.toBeInstanceOf(PrincipalResolutionError);
  });

  it("reads CRON_SECRET once, when built", async () => {
    vi.stubEnv("CRON_SECRET", "tick-secret");
    const resolve = createSchedulerPrincipalResolver({ orgId: "org_lab", userId: "clock" });
    vi.stubEnv("CRON_SECRET", "changed-later");
    await expect(Promise.resolve(resolve(context(SCHEDULED_TRANSPORT_SOURCE, "Bearer tick-secret")))).resolves.toEqual({ userId: "clock", orgId: "org_lab" });
  });

  it("refuses to build without CRON_SECRET, naming ensureCronSecret", () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(() => createSchedulerPrincipalResolver({ orgId: "org_lab" })).toThrow(/ensureCronSecret/);
  });
});

describe("ensureCronSecret", () => {
  it("keeps a set CRON_SECRET, and makes one for the process when it is unset", () => {
    vi.stubEnv("CRON_SECRET", "already");
    expect(ensureCronSecret()).toBe("already");
    vi.stubEnv("CRON_SECRET", "");
    const made = ensureCronSecret();
    expect(made.length).toBeGreaterThan(0);
    expect(process.env.CRON_SECRET).toBe(made);
    expect(ensureCronSecret()).toBe(made);
  });
});
