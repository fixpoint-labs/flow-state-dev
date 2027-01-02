/**
 * Which built-in teammates can keep routines of their own, as the page reads it off the roster: the
 * ones on a worker flow that carries the routine tools, whatever their own files name. The panel offers
 * *Routines* on those alone, since its *New routine* asks the teammate to save one.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openWorkstation } from "../host.mts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("the built-in teammates that keep routines", () => {
  it("are the three on a flow with the tools, and not Plugin Manager, Plugin Builder or a coding agent", async () => {
    const root = mkdtempSync(join(tmpdir(), "workstation-routines-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, "repo");
    execFileSync("git", ["init", "-q", repo]);
    const flowState = await openWorkstation({
      store: join(root, "workstation.sqlite"),
      model: "openai/gpt-6-luna",
      userId: "alice",
      workdir: repo,
      runsRoot: join(root, "runs"),
      scriptedHarnessStepMs: 50,
      modelResolver: Object.assign((modelId: string) => ({ modelId }), { resolveId: (id: string) => id }) as never,
    });
    cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
    const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
    const entries = await createWorkforceClient(createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) })).roster();
    const keep = (can: boolean) => entries.filter((entry) => entry.managesRoutines === can).map((entry) => entry.id).sort();
    expect(keep(true)).toEqual(["teammates.chief-of-staff", "teammates.researcher", "teammates.writer"]);
    expect(keep(false)).toEqual(expect.arrayContaining(["teammates.claude-code", "teammates.plugin-builder", "teammates.plugin-manager"]));
  });
});
