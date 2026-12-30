/**
 * Guard: `@flow-state-dev/claude-code/browser` stays browser-safe. A page that
 * draws a run's `claude-code-loaded` line imports it; the package root runs
 * Claude Code and imports Node built-ins, so one import from the root on this
 * graph fails the page's build.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findNodeBuiltinsFromEntry } from "@flow-state-dev/testing/bundle";
import { describe, expect, it } from "vitest";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("@flow-state-dev/claude-code/browser", () => {
  it("reaches no Node built-in, in this package or a workspace package it imports", () => {
    expect(findNodeBuiltinsFromEntry(path.join(pkgRoot, "src/sdk/browser.ts"), { followWorkspacePackages: true })).toEqual([]);
  });

  it("is the file a consumer imports, and carries the line's reader", async () => {
    const published = await import("@flow-state-dev/claude-code/browser");
    expect(published).toBe(await import("../../src/sdk/browser"));
    expect(typeof published.readClaudeCodeLoaded).toBe("function");
  });

  it("finds the Node built-in the package root reaches, so the walk can fail", () => {
    expect(findNodeBuiltinsFromEntry(path.join(pkgRoot, "src/sdk/index.ts"), { followWorkspacePackages: true })).not.toEqual([]);
  });
});
