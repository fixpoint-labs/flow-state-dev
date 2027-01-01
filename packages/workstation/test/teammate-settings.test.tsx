// @vitest-environment happy-dom
/**
 * A teammate's model is its setting, changed in the dialog that hires or edits
 * it, not per message. A reply on a model with no key or gateway fails only
 * once it's sent, so the form shows where each model's calls would go and
 * won't take one that can't go anywhere. A save names only the settings it
 * changed (`settingsPatch`), because a whole `settings` would wipe the ones the
 * page never sees (Lead's delegates and mixins). A teammate has no coding
 * harness of its own (its coders do), so neither form offers one. Each case
 * fails if a route or reason stops showing, an unreachable model can be
 * picked, a save sends settings it didn't change, a form offers a coding
 * harness, or the dialog stops closing or giving focus back.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withModelRoutes } from "../flows/lab-context.mts";
import { EditForm, HireForm, shortModelName, TeammateDialog, type SettingsChoices } from "../src/components/TeammateForms";

afterEach(cleanup);

const MODELS = [
  { id: "openai/gpt-6-luna", available: true, via: "Vercel AI Gateway" },
  { id: "anthropic/claude-opus-5-5", available: true, via: "anthropic key" },
  { id: "xai/grok-5", available: false, reason: "no key or gateway for xai" },
];
const CHOICES: SettingsChoices = { models: MODELS };

const options = (select: HTMLElement) => [...(select as HTMLSelectElement).options].map((o) => ({ text: o.textContent, disabled: o.disabled }));

describe("the model field", () => {
  it("lists every model with its route, and an unreachable one with why, which can't be picked", () => {
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openai/gpt-6-luna" }} onSave={vi.fn()} onCancel={() => {}} />);
    expect(options(screen.getByLabelText("Model for Lead"))).toEqual([
      { text: "GPT-6 Luna · via Vercel AI Gateway", disabled: false },
      { text: "Claude Opus 5.5 · via anthropic key", disabled: false },
      { text: "grok-5 · no key or gateway for xai", disabled: true },
    ]);
  });

  it("offers, in either form, no coding harness of a teammate's own", () => {
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openai/gpt-6-luna" }} onSave={vi.fn()} onCancel={() => {}} />);
    render(<HireForm choices={CHOICES} defaults={{ model: "openai/gpt-6-luna" }} onHire={vi.fn()} onCancel={() => {}} />);
    expect(screen.queryAllByLabelText(/coding harness/i)).toEqual([]);
    // Each form's model, and the hire's list.
    expect(screen.getAllByRole("combobox")).toHaveLength(3);
  });

  it("saves only the settings changed, so the ones the page can't see survive", async () => {
    const onSave = vi.fn(async () => {});
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openai/gpt-6-luna" }} onSave={onSave} onCancel={() => {}} />);
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Model for Lead"), { target: { value: "anthropic/claude-opus-5-5" } });
    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ settingsPatch: { model: "anthropic/claude-opus-5-5" } }));
  });

  it("picks the teammate's look, a bot face and a color, and saves only what changed as its icon and color", async () => {
    const onSave = vi.fn(async () => {});
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openai/gpt-6-luna", icon: "pip", color: "amber" }} onSave={onSave} onCancel={() => {}} />);
    const faces = screen.getByRole("radiogroup", { name: "Face for Lead" });
    const colors = screen.getByRole("radiogroup", { name: "Color for Lead" });
    expect(screen.getAllByRole("radio").length).toBe(11 + 8);
    // Each of the eleven faces is a bot of its own: no two draw the same.
    expect(new Set([...faces.querySelectorAll("[data-avatar] svg")].map((svg) => svg.innerHTML)).size).toBe(11);
    expect(faces.querySelector("[aria-checked=true]")?.getAttribute("aria-label")).toBe("pip");
    // Every face is drawn in the color picked, so the pick is seen as it will look.
    fireEvent.click(screen.getByRole("radio", { name: "teal" }));
    expect([...faces.querySelectorAll("[data-avatar]")].map((a) => a.getAttribute("data-avatar"))).toEqual(Array(11).fill("teal"));
    fireEvent.click(screen.getByRole("radio", { name: "hex" }));
    expect(screen.getByRole("radio", { name: "hex" }).getAttribute("aria-checked")).toBe("true");
    expect(colors.querySelector("[aria-checked=true]")?.getAttribute("aria-label")).toBe("teal");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ settingsPatch: { icon: "hex", color: "teal" } }));
  });

  it("still shows a teammate's own model the lab's list doesn't name", () => {
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openai/gpt-6-sol" }} onSave={vi.fn()} onCancel={() => {}} />);
    expect((screen.getByLabelText("Model for Lead") as HTMLSelectElement).value).toBe("openai/gpt-6-sol");
  });

  // It runs on the team's model until someone chooses: silent, the form would show a model nobody is using.
  it("asks for a new model when the saved one names an account or can't run", () => {
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openrouter:openai/gpt-6-sol" }} onSave={vi.fn()} onCancel={() => {}} />);
    expect(screen.getByText(/names an account.*runs on the team's model. Pick a model/)).toBeTruthy();
    cleanup();
    render(<EditForm name="Lead" choices={CHOICES} current={{ model: "openai/gpt-5" }} onSave={vi.fn()} onCancel={() => {}} />);
    expect(screen.getByText(/openai\/gpt-5 is turned off or not on the list/)).toBeTruthy();
  });

  it("hires with the lab's defaults left alone, and with a pick as the teammate's own", async () => {
    const onHire = vi.fn(async () => {});
    render(<HireForm choices={CHOICES} defaults={{ model: "openai/gpt-6-luna" }} onHire={onHire} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Teammate name"), { target: { value: "Tester" } });
    fireEvent.change(screen.getByLabelText("Teammate role"), { target: { value: "Writes tests" } });
    fireEvent.change(screen.getByLabelText("Model for the new teammate"), { target: { value: "anthropic/claude-opus-5-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenCalledWith({ id: "tester", description: "Writes tests", instructions: "", settings: { model: "anthropic/claude-opus-5-5" } }));
  });

  it("hires into the list picked, and says nothing of it when Sessions is left picked, as everywhere else a worker is made", async () => {
    const onHire = vi.fn(async () => {});
    render(<HireForm onHire={onHire} onCancel={() => {}} />);
    const list = screen.getByLabelText("List for the new teammate") as HTMLSelectElement;
    expect([list.selectedOptions[0]!.textContent, ...[...list.options].map((o) => o.textContent)]).toEqual(["Sessions", "Direct Reports", "Sessions"]);
    fireEvent.change(screen.getByLabelText("Teammate name"), { target: { value: "Tester" } });
    fireEvent.change(screen.getByLabelText("Teammate role"), { target: { value: "Writes tests" } });
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenLastCalledWith({ id: "tester", description: "Writes tests", instructions: "" }));
    fireEvent.change(list, { target: { value: "ongoing" } });
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenLastCalledWith({ id: "tester", description: "Writes tests", instructions: "", settings: { userSession: "ongoing" } }));
  });

  it("reads a model by its name alone, whatever its provider or route", () => {
    expect(shortModelName("openrouter:openai/gpt-6-sol")).toBe("GPT-6 Sol");
    expect(shortModelName("openrouter:acme/one")).toBe("one");
    expect(shortModelName("openrouter:nvidia/nemotron-3.5-super-vl:free")).toBe("nemotron-3.5-super-vl:free");
    expect(shortModelName("vercel:gpt-6-luna")).toBe("gpt-6-luna");
  });
});

describe("the dialog", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Edit teammate
        </button>
        <TeammateDialog open={open} onOpenChange={setOpen} title="Edit Lead" description="Lead's settings.">
          <EditForm name="Lead" choices={CHOICES} current={{}} onSave={async () => setOpen(false)} onCancel={() => setOpen(false)} />
        </TeammateDialog>
      </>
    );
  }

  it("opens over the page, and Cancel closes it and gives focus back to the button that opened it", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Edit teammate" });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog", { name: "Edit Lead" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("closes on Escape", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Edit teammate" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("the lab's context", () => {
  // The page gets each model's route from the server, which has the keys; the page never does.
  it("gives each model its route by key name, and never the key", () => {
    const env = { AI_GATEWAY_API_KEY: "gateway-secret" };
    const answer = withModelRoutes({ folder: "/w", folderProblem: null, coding: { on: true as const }, githubProblem: null, setup: null, checks: [], pass: [], model: "openai/gpt-6-luna", models: ["openai/gpt-6-luna", "openrouter:openai/gpt-6-sol"], delegates: {}, plugins: {} }, env);
    expect(answer).toMatchObject({
      models: [
        { id: "openai/gpt-6-luna", available: true, via: "Vercel AI Gateway" },
        { id: "openrouter:openai/gpt-6-sol", available: false, reason: "OPENROUTER_API_KEY is not set" },
      ],
    });
    expect(JSON.stringify(answer)).not.toContain("gateway-secret");
  });
});
