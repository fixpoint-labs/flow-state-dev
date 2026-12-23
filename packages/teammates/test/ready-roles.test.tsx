// @vitest-environment happy-dom
/**
 * Hiring starts from a ready role or from blank, so a new user has an obvious first hire. A role
 * fills in everything a hire needs but the model, which stays the lab's unless picked, and every
 * field stays editable: what is sent is what the form shows. Start blank empties it again, and a
 * blank hire sends no look, as before.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HireForm } from "../src/components/TeammateForms";
import { READY_ROLES } from "../src/lib/ready-roles";

afterEach(cleanup);

const editor = READY_ROLES.find((role) => role.name === "Editor")!;
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement | HTMLTextAreaElement).value;

describe("hiring from a ready role", () => {
  it("offers the ready roles and Start blank, starting blank", () => {
    render(<HireForm onHire={vi.fn()} onCancel={() => {}} />);
    const start = screen.getByRole("radiogroup", { name: "Start from" });
    expect(within(start).getAllByRole("radio").map((radio) => radio.textContent)).toEqual([...READY_ROLES.map((role) => role.name), "Start blank"]);
    expect(within(start).getByRole("radio", { name: "Start blank" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("radiogroup", { name: "Face for the new teammate" })).toBeNull();
  });

  it("fills the form from the role, and hires with what the form shows after an edit, and the tools to read the folder its instructions name", async () => {
    const onHire = vi.fn(async () => {});
    render(<HireForm defaults={{ model: "openai/gpt-6-luna" }} onHire={onHire} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("radio", { name: "Editor" }));
    expect(value("Teammate name")).toBe("Editor");
    expect(value("Teammate role")).toBe(editor.description);
    expect(value("Teammate instructions")).toBe(editor.instructions);
    expect(screen.getByRole("radiogroup", { name: "Face for the new teammate" }).querySelector("[aria-checked=true]")?.getAttribute("aria-label")).toBe(editor.icon);
    fireEvent.change(screen.getByLabelText("Teammate name"), { target: { value: "Copyeditor" } });
    fireEvent.click(screen.getByRole("radio", { name: "teal" }));
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() =>
      expect(onHire).toHaveBeenCalledWith({ id: "copyeditor", description: editor.description, instructions: editor.instructions, settings: { icon: editor.icon, color: "teal", tools: ["globProjectSource", "readProjectSource", "grepProjectSource"] } }),
    );
  });

  it("empties the form again on Start blank, and a blank hire sends no look", async () => {
    const onHire = vi.fn(async () => {});
    render(<HireForm onHire={onHire} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("radio", { name: "Reviewer" }));
    fireEvent.click(screen.getByRole("radio", { name: "Start blank" }));
    expect([value("Teammate name"), value("Teammate role"), value("Teammate instructions")]).toEqual(["", "", ""]);
    fireEvent.change(screen.getByLabelText("Teammate name"), { target: { value: "Tester" } });
    fireEvent.change(screen.getByLabelText("Teammate role"), { target: { value: "Writes tests" } });
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenCalledWith({ id: "tester", description: "Writes tests", instructions: "" }));
  });
});
