// FIX-3538.
/**
 * The `pull-request-reviewer` plugin in the real Workstation host: what is packed, the slot it fills, and
 * what its model is shown. What a review leads to is `packages/github/test/pull-request-reviewed.test.ts`.
 *
 * Its findings name lines, and the coding task edits the line named, so the model must be shown each line's
 * number rather than count it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KitInstance } from "@flow-state-dev/core";
import { github, type PullRequestDiff } from "@flow-state-dev/github";
import { closePlugins, openPlugin, packExample, scriptedModel } from "./example-plugin-host";

const SLUG = "pull-request-reviewer";
type Judge = { config: { user: (diff: PullRequestDiff) => string } };
// By a name tsc doesn't follow: from the plugin's own folder it finds no packages, which the host gives it when it runs.
const SOURCE = "../../../plugins/pull-request-reviewer/kit/index.ts";
const { default: reviewer } = (await import(/* @vite-ignore */ SOURCE)) as { default: (config: object) => KitInstance };
/** What the plugin's kit puts in each slot. */
const fills = () => (reviewer({}).definition.contributes as unknown as (args: { config: object }) => Record<string, Record<string, Judge>>)({ config: {} });

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV_|WORKSTATION_)|_API_KEY$/.test(name)) vi.stubEnv(name, "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await closePlugins();
});

describe("the pull request reviewer plugin", () => {
  it("commits the bundle and manifest its source packs to", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(files).toEqual(["README.md", "kit/bundle.mjs", "kit/index.ts", "package.json"]);
    expect(committed).toEqual(built);
  });

  it("fills the GitHub kit's own slot, under the name a review signs", () => {
    expect(Object.keys(fills())).toEqual([github.slots.reviewers]);
    expect(Object.keys(fills()[github.slots.reviewers]!)).toEqual([SLUG]);
  });

  it("opens in Workstation once added", async () => {
    const app = await openPlugin(SLUG, { model: scriptedModel([]).resolver });
    expect((await app.fetcher("http://localhost/api/flows")).status).toBe(200);
  });

  it("shows the model the goal, each new line's number, and what was left out", () => {
    const prompt = fills()[github.slots.reviewers]![SLUG]!.config.user({
      title: "Add totals",
      description: "",
      goal: "An invoice shows its total.",
      files: [{ path: "src/a.ts", status: "modified", previousPath: null, patch: "@@ -10,2 +10,3 @@ total\n one\n-two\n+TWO\n+three" }],
      omitted: ["huge.bin"],
    });
    expect(prompt).toContain("Goal: An invoice shows its total.");
    expect(prompt).toContain("  10  one\n     -two\n  11 +TWO\n  12 +three");
    expect(prompt).toContain("huge.bin");
  });
});
