// @vitest-environment happy-dom
/**
 * A Claude Code run's first line: what the run reported it loaded. It names the
 * model, each CLAUDE.md file, the skill count and the effort (marked asked until
 * the run reports it), and opens to the skills by name.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CLAUDE_CODE_LOADED } from "@flow-state-dev/claude-code/browser";
import { drawLines, linesOf } from "./lines";

afterEach(cleanup);

const loaded = (value: Record<string, unknown>) => ({
  id: "l1", requestId: "r1", status: "completed", itemIndex: 0, ts: 0,
  provenance: { blockName: "claude-code", blockInstanceId: "claude-code", phase: "main" },
  type: "data", dataType: CLAUDE_CODE_LOADED, key: "claude-code-loaded:x", value,
});
const VALUE = { model: "claude-big-2", instructions: ["/work/repo/CLAUDE.md"], skills: ["zebra-check", "issue-spec"], effort: { level: "high", reported: true } };
const region = () => screen.getByRole("region", { name: "What Claude Code loaded" });

describe("what a Claude Code run loaded", () => {
  it("names the model, each CLAUDE.md, the skill count and the effort the run reported", () => {
    drawLines(linesOf([loaded(VALUE)]));
    const text = region().textContent ?? "";
    expect(text).toContain("claude-big-2");
    expect(text).toContain("repo/CLAUDE.md");
    expect(text).toContain("2 skills");
    expect(text).toContain("effort high");
    expect(text).not.toContain("(asked)");
    expect(text).not.toContain("zebra-check");
  });

  it("marks an effort the run hasn't reported yet as asked", () => {
    drawLines(linesOf([loaded({ ...VALUE, effort: { level: "high", reported: false } })]));
    expect(region().textContent).toContain("effort high (asked)");
  });

  it("opens to the skills by name and each CLAUDE.md in full", async () => {
    drawLines(linesOf([loaded(VALUE)]));
    fireEvent.click(screen.getByRole("button", { name: "Show what Claude Code loaded" }));
    await waitFor(() => expect(region().textContent).toContain("zebra-check"));
    expect(region().textContent).toContain("issue-spec");
    expect(region().textContent).toContain("/work/repo/CLAUDE.md");
  });

  it("says when no CLAUDE.md loaded", () => {
    drawLines(linesOf([loaded({ ...VALUE, instructions: [] })]));
    expect(region().textContent).toContain("no CLAUDE.md");
  });
});
