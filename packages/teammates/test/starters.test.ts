/**
 * An empty conversation with Researcher or Writer offers first asks in its own line of work, read
 * from the worker's file (`starters:`), not a generic "What can you help me with?". The asks travel
 * with the worker, so they reach the page through the roster like its face and color; a worker
 * whose file sets none keeps the generic lines.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient, type RosterEntry } from "@flow-state-dev/workforce/browser";
import { openTeammates } from "../host.mts";
import { starterLines } from "../src/lib/first-run";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The built-in roster as the page reads it, from a started lab with no turn run. */
async function roster(): Promise<RosterEntry[]> {
  const root = mkdtempSync(join(tmpdir(), "teammates-starters-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  const flowState = await openTeammates({
    store: join(root, "teammates.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: repo,
    runsRoot: join(root, "runs"),
    scriptedHarnessStepMs: 50,
    modelResolver: Object.assign((modelId: string) => ({ modelId }), { resolveId: (id: string) => id }) as never,
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  return createWorkforceClient(createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) })).roster();
}

describe("an empty conversation's first asks", () => {
  it("are each built-in teammate's own, from its file, and differ between Researcher and Writer", async () => {
    const entries = await roster();
    const of = (id: string) => starterLines(entries.find((entry) => entry.id === id)!, []);
    const researcher = of("teammates.researcher");
    const writer = of("teammates.writer");
    expect(researcher).toHaveLength(3);
    expect(writer).toHaveLength(3);
    expect(researcher).not.toEqual(writer);
    expect([...researcher, ...writer]).not.toContain("What can you help me with?");
  });

  it("stay the generic ones for a worker whose file sets none", () => {
    const hire = { id: "u.editor", flow: "agent", standard: false, description: null, name: "Editor", teamName: null, forkedFrom: null, edited: false, settings: {} } satisfies RosterEntry;
    expect(starterLines(hire, [])).toEqual(["What can you help me with?", "What have you worked on so far?"]);
    expect(starterLines({ ...hire, settings: { starters: ["", 4] } }, [])).toEqual(["What can you help me with?", "What have you worked on so far?"]);
  });
});
