/**
 * A task's card, chat card and sheet name the model its run reported as a
 * person reads it (*Sonnet 5.5*), not as the vendor's id (`claude-sonnet-5-5`):
 * the id is for the run, the name for whoever scans the list.
 *
 * Red state: with `modelLabel` returning its input, every case reads the id.
 */
import { describe, expect, it } from "vitest";
import { modelLabel } from "../src/lib/harness";
import { modelOf } from "../src/lib/task";

describe("a model's name for a person", () => {
  it.each([
    ["claude-sonnet-5-5", "Sonnet 5.5"],
    ["claude-opus-4-8-20260115", "Opus 4.8"],
    ["claude-opus-5-5[1m]", "Opus 5.5"],
    ["openrouter:anthropic/claude-haiku-5.5", "Haiku 5.5"],
    ["gpt-5.5-codex", "GPT-5.5 Codex"],
    ["gpt-6-luna", "GPT-6 Luna"],
    ["composer-2", "Composer 2"],
    ["sonnet", "Sonnet"],
  ])("reads %s as %s", (id, name) => {
    expect(modelLabel(id)).toBe(name);
  });

  it("is what a task's card shows for the model its run reported, and nothing when it reported none", () => {
    expect(modelOf({ spend: { model: "claude-sonnet-5-5" } as never })).toBe("Sonnet 5.5");
    expect(modelOf({ spend: undefined })).toBeUndefined();
  });
});
