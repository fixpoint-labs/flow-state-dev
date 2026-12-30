/**
 * Guard: `@flow-state-dev/projects/browser` stays browser-safe.
 *
 * A client component imports that subpath for the project keys, the project
 * address helpers and the resource refs a panel reads with. A browser bundler
 * cannot resolve a Node built-in, so one module on that graph importing one
 * (the package root reaches `engine/host`) fails the consumer's page at
 * compile time. The walk follows workspace-package specifiers into their
 * source, the same as Workforce's own `/browser` guard.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findNodeBuiltinsFromEntry } from "@flow-state-dev/testing/bundle";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browserEntry = path.join(pkgRoot, "src/browser.ts");

describe("@flow-state-dev/projects/browser", () => {
  it("reaches no Node built-in, in this package or a workspace package it imports", () => {
    const offenders = findNodeBuiltinsFromEntry(browserEntry, { followWorkspacePackages: true });
    expect(
      offenders,
      `the browser entry reaches Node built-ins:\n${offenders.join("\n")}\n\n` +
        "Move the name a browser needs into a leaf module and export it from there."
    ).toEqual([]);
  });

  it("resolves, as a consumer imports it, to the file the walk starts from", async () => {
    // A consumer goes through `exports["./browser"]`; if that pointed anywhere
    // else, the walk above would be guarding the wrong module.
    const published = await import("@flow-state-dev/projects/browser");
    expect(published).toBe(await import("../src/browser"));
  });

  it("still exports the names an app's browser code imports", async () => {
    // The other direction: emptying the entry would pass the walk above.
    const entry = await import("@flow-state-dev/projects/browser");
    const address = { visibility: "shared", id: "apollo" } as const;
    expect(entry.parseProjectRef(entry.projectRef(address))).toEqual(address);
    expect(typeof entry.PROJECTS_FLOW).toBe("string");
    expect(entry.projectsResource).toBeDefined();
    expect(entry.privateProjectsResource).toBeDefined();
  });

  it("finds the Node built-in the package root reaches", () => {
    // Proves the walk sees offenders: the root is not browser-safe.
    const offenders = findNodeBuiltinsFromEntry(path.join(pkgRoot, "src/index.ts"), {
      followWorkspacePackages: true,
    });
    expect(offenders).not.toEqual([]);
  });
});
