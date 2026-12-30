/**
 * The scripted coder's answer. A host that fills several harness ids with the
 * scripted coder passes `reportsAs`, so a check can read off a run's answer
 * which id ran a task, on what model and with what access: the one place a
 * model-free run says what it was handed. Without it the answer stays the one
 * line every other host shows.
 */
import { describe, expect, it } from "vitest";
import { scriptedReport } from "../src/scripted-harness";

describe("the scripted coder's answer", () => {
  it("is the one line when the host names no id to report as", () => {
    expect(scriptedReport({ model: "codex-m2", access: "read-only" })).toBe("A scripted run, no model: it wrote SCRIPTED-RUN.md.");
  });

  it("ends with the id, the model's id and the access the run was handed", () => {
    expect(scriptedReport({ model: { id: "codex-m2", params: { effort: "high" } }, access: "read-only" }, "codex")).toMatch(/ Ran as codex, model codex-m2, access read-only\.$/);
  });

  it("says none for a model or an access the runner handed none of, never a default it didn't run", () => {
    expect(scriptedReport({}, "cursor")).toMatch(/ Ran as cursor, model none, access none\.$/);
  });
});
