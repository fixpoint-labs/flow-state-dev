// @vitest-environment happy-dom
/**
 * An answered approval is a quiet line that says how you answered, folded
 * over what the call you answered does: the tool and its arguments, read
 * from the call itself, so a reader can check what was approved.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { answered, approval, call, drawLines, linesOf } from "./lines";

afterEach(cleanup);

/** The line's unfolded body, or null while folded: Radix keeps a hidden, empty element for the trigger's `aria-controls`. */
const shownBody = (line: Element) => line.querySelector<HTMLElement>('[data-part="body"]:not([hidden])');

const INSTRUCTIONS = "You review pull requests.\n\n## When one opens\n\nRead its diff and reply on its task.";
const HIRE_ARGS = { id: "reviewer", description: "Reviews each new pull request.", instructions: INSTRUCTIONS, settings: { tools: ["globProjectSource", "readProjectSource"] } };
// The stop names the call it holds in its block instance id, as the engine writes it: `tool[<name>][<step>:<callId>]`, escaped.
const stop = (data?: Record<string, unknown>) => ({
  ...approval("s1", "r1", "sus_1", 'Hire worker "reviewer" on flow "agent" with tools globProjectSource, readProjectSource?'),
  blockInstanceId: "r1:root/branch[plain]/tool[hire][0%3Ac-h1]/tap[0]:0",
  ...(data === undefined ? {} : { data }),
});
const hire = call("h1", "r1", "hire", HIRE_ARGS, "completed", { id: "reviewer", flow: "agent" });
const region = () => screen.getByRole("region", { name: "Lead asks" });

describe("an answered approval", () => {
  it("is one quiet line while folded: how you answered and what was asked, none of the call's arguments", () => {
    drawLines(linesOf([hire, stop(), answered("a1", "r1", "sus_1", "approved")]), { who: "Lead" });
    const line = region();
    expect(line.getAttribute("data-resolution")).toBe("approved");
    expect(line.textContent).toContain("You approved");
    expect(line.textContent).toContain('Hire worker "reviewer"');
    expect(line.textContent).not.toContain("When one opens");
    expect(shownBody(line)).toBeNull();
  });

  it("unfolds to the call it approved: the tool, then each argument, instructions as Markdown", async () => {
    drawLines(linesOf([hire, stop(), answered("a1", "r1", "sus_1", "approved")]), { who: "Lead" });
    fireEvent.click(screen.getByRole("button", { name: "Show what you approved" }));
    const body = await waitFor(() => shownBody(region())!);
    expect(body.textContent).toContain("hire");
    expect(body.textContent).toContain("Reviews each new pull request.");
    expect(body.querySelector("h2")?.textContent).toBe("When one opens");
    expect(body.textContent).toContain("globProjectSource, readProjectSource");
    fireEvent.click(screen.getByRole("button", { name: "Hide what you approved" }));
    await waitFor(() => expect(shownBody(region())).toBeNull());
  });

  it("draws the first line of a Markdown approval, and names a connector's tool as the approval did", async () => {
    const asked = { ...stop(), title: "Notes: Update note", message: 'Change **Milk** to `Eggs`?\n\n```json\n{ "text": "Eggs" }\n```', blockInstanceId: "r1:root/tool[mcp__notes__update_note][0%3Ac-u1]:0" };
    drawLines(linesOf([call("u1", "r1", "mcp__notes__update_note", { text: "Eggs" }, "completed", {}), asked, answered("a1", "r1", "sus_1", "approved")]), { who: "Lead" });
    await waitFor(() => expect(region().textContent).toContain("Change Milk to Eggs?"));
    expect(region().textContent).not.toContain("json");
    fireEvent.click(screen.getByRole("button", { name: "Show what you approved" }));
    const body = await waitFor(() => shownBody(region())!);
    expect(body.textContent).toContain("Notes: Update note");
    expect(body.textContent).not.toContain("mcp__");
  });

  it("says you rejected one you rejected", () => {
    drawLines(linesOf([hire, stop(), answered("a1", "r1", "sus_1", "rejected")]), { who: "Lead" });
    expect(region().textContent).toContain("You rejected");
  });

  it("unfolds to the stop's own details when the call isn't among the lines", async () => {
    drawLines(linesOf([stop({ worker: "reviewer", tools: ["globProjectSource"] }), answered("a1", "r1", "sus_1", "approved")]), { who: "Lead" });
    fireEvent.click(screen.getByRole("button", { name: "Show what you approved" }));
    const body = await waitFor(() => shownBody(region())!);
    expect(body.textContent).toContain("reviewer");
    expect(body.textContent).toContain("globProjectSource");
  });

  it("names a nested argument by its parent when another argument has its name", async () => {
    const clash = { ...call("h1", "r1", "hire", { name: "reviewer", options: { name: "nightly", depth: 2 } }), toolCall: { callId: "c-h1", name: "hire", arguments: JSON.stringify({ name: "reviewer", options: { name: "nightly", depth: 2 } }) } };
    drawLines(linesOf([clash, stop(), answered("a1", "r1", "sus_1", "approved")]), { who: "Lead" });
    fireEvent.click(screen.getByRole("button", { name: "Show what you approved" }));
    const body = await waitFor(() => shownBody(region())!);
    expect([...body.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Tool", "Name", "Options name", "Depth"]);
  });

  it("points its toggle at the element that unfolds", async () => {
    drawLines(linesOf([hire, stop(), answered("a1", "r1", "sus_1", "approved")]), { who: "Lead" });
    const toggle = screen.getByRole("button", { name: "Show what you approved" });
    fireEvent.click(toggle);
    const body = await waitFor(() => shownBody(region())!);
    expect(toggle.getAttribute("aria-controls")).toBe(body.id);
  });

  it("control: one still waiting is the card with Approve and Reject", () => {
    drawLines(linesOf([hire, stop()]), { who: "Lead", canAnswer: true });
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });
});
