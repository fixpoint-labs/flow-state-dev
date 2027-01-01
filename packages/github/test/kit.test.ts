/**
 * GitHub as a kit: an app that lists `github({ provider })` beside `workforce(…)` serves GitHub's
 * webhook address and hears its events, and one that doesn't has no such address.
 *
 * Graded on what the running app serves and stores, never on what the kit's install returns.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workItems } from "@flow-state-dev/work-items";
import { workforce } from "@flow-state-dev/workforce/kit";
import { bootSubscriptionsHost, event, github as provider } from "../../workforce/test/subscriptions-harness";
import { github, githubServiceFlow, githubSubscriptionProvider, type GitHubSubscriptionProvider } from "../src";

const states: FlowState[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
});

const real = githubSubscriptionProvider({ token: () => undefined });

/** An app over `kits`, and the flows it serves. */
async function served(kits: readonly unknown[]): Promise<readonly string[]> {
  const state = createFlowState({ kits, stores: { default: { primary: inMemoryStores() } } } as never);
  states.push(state);
  await state.ready();
  return state.meta.flowKeys;
}

describe("GitHub as a kit", () => {
  it("serves GitHub's service flow under its one name, listed before the kits it needs or after them, and nothing without the kit", async () => {
    expect(await served([workforce({}), workItems(), github({ provider: real })])).toContain("github-service");
    expect(await served([github({ provider: real }), workItems(), workforce({})])).toContain("github-service");
    expect(await served([workforce({})])).not.toContain("github-service");
  });

  it("refuses to start without workforce, which delivers what it hears", async () => {
    await expect(served([github({ provider: real }), workItems()])).rejects.toThrow(/workforce/);
  });

  it("refuses to start without the work items kit, which keeps each pull request's record", async () => {
    await expect(served([workforce({}), github({ provider: real })])).rejects.toThrow(/requires kit "work-items"/);
  });

  it("refuses config with no provider, or with a key it doesn't take", () => {
    expect(() => github({} as never)).toThrow(/`provider` is GitHub's provider/);
    expect(() => github({ provider: real, polling: true } as never)).toThrow(/polling/);
  });

  // The installation is workforce's to hand over: an app's own would file events under another hire.
  it("refuses an installation in its config", () => {
    expect(() => github({ provider: real, installation: {} } as never)).toThrow(/installation/);
  });
});

describe("GitHub's service flow", () => {
  it("hands an event nobody heard on when the app lists its kind, and not without", async () => {
    for (const forwards of [{ kinds: ["issue"] }, undefined]) {
      const host = bootSubscriptionsHost({
        serviceFlow: (installation: WorkerInstallation) =>
          githubServiceFlow({ provider: provider as GitHubSubscriptionProvider, installation, ...(forwards === undefined ? {} : { forwards }) }) as never,
      });
      try {
        const routed = await host.route(event({ kind: "issue", threads: ["github:acme/api", "github:acme/api#77"] }));
        expect((routed.output as { unmatched?: unknown }).unmatched).toEqual({ forwarded: 0, dropped: forwards === undefined ? "kind not forwarded" : "no coordinator follows" });
      } finally {
        await host.dispose();
      }
    }
  });
});
