// @vitest-environment happy-dom
/**
 * A teammate's reply carries a Copy, so an answer goes into a doc or an email in one click,
 * as Markdown, the way the reply was written. What you said yourself has none: you have it.
 */
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawLines, linesOf, message } from "./lines";

afterEach(cleanup);

describe("Copy on a reply", () => {
  it("copies the reply's Markdown, and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    drawLines(linesOf([message("u", "q1", "user", "Summarize the launch plan."), message("a", "q1", "assistant", "## Plan\n\n- Ship **Monday**")]));
    const copies = screen.getAllByRole("button", { name: "Copy reply" });
    expect(copies).toHaveLength(1);
    await act(async () => fireEvent.click(copies[0]!));
    expect(writeText).toHaveBeenCalledWith("## Plan\n\n- Ship **Monday**");
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("leaves a refused clipboard quiet: no Copied", async () => {
    const writeText = vi.fn(async () => Promise.reject(new Error("denied")));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    drawLines(linesOf([message("a", "q1", "assistant", "Done.")]));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy reply" })));
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });
});
