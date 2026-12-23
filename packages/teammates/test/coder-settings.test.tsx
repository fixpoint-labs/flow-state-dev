// @vitest-environment happy-dom
// FIX-3295.
/**
 * *Can hand coding to* is where a user says which coders a teammate can hand
 * work to, so what is ticked must be what the teammate can do: on for Chief of
 * Staff (`delegates: all`), off for Researcher and a new hire until ticked.
 * A save writes only what changed, and never the roster written out: that
 * would drop everyone hired later. Each case fails if a default tick is
 * wrong, an untick writes a list in place of an exception, a tick loses the
 * delegates a teammate already has, a save sends a setting left as it was, or
 * the section draws with the plugin left out or with no coder on the roster.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { settingsForCoders } from "../src/lib/coder-ticks";
import type { TeammatesWorkerSettingsProps } from "../kit.mts";
import { scriptedServer, ScriptedProvider } from "./scripted-server";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  setUiFills();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const CODER = "teammates.coder";

function lab() {
  const server = scriptedServer({ speed: 0.05 });
  render(<ScriptedProvider server={server}><App /></ScriptedProvider>);
  return server;
}

const open = async (name: string) => {
  const entry = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-worker-name="${name}"]`) ?? screen.getAllByRole("button", { name: new RegExp(`^${name}`) })[0];
    if (!found) throw new Error(`no ${name} in the list`);
    return found;
  });
  await act(async () => void fireEvent.click(entry));
  await screen.findByLabelText(`Message ${name}`);
};
const edit = async (name: string) => {
  await open(name);
  fireEvent.click(screen.getByRole("button", { name: /^Details for / }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit teammate" }));
  return within(await screen.findByRole("form", { name: `Edit ${name}` }));
};
const coderTick = async () => (await screen.findByRole("checkbox", { name: "Coder" })) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

describe("Can hand coding to, in Edit teammate", () => {
  it("is on for Chief of Staff, and unticking saves an exception, not the roster written out", async () => {
    const server = lab();
    await edit("Lead");
    const tick = await coderTick();
    expect(tick.checked).toBe(true);
    expect(save().disabled).toBe(true);
    fireEvent.click(tick);
    expect(tick.checked).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(server.rosterWrites).toEqual([{ action: "edit", input: { id: "teammates.chief-of-staff", settingsPatch: { delegatesExcept: [CODER] } } }]));
    // What the conversation offers follows: no picker for where its coding tasks start.
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Code with/ })).toBeNull());
  });

  it("is off for Researcher, and ticking it lists the coder and gives its conversation Code with", async () => {
    const server = lab();
    await edit("Researcher");
    const tick = await coderTick();
    expect(tick.checked).toBe(false);
    fireEvent.click(tick);
    fireEvent.click(save());
    await waitFor(() => expect(server.rosterWrites).toEqual([{ action: "edit", input: { id: "teammates.researcher", settingsPatch: { delegates: [CODER] } } }]));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Code with/ })).not.toBeNull());
  });

  it("has nothing to save once a tick is put back", async () => {
    lab();
    await edit("Researcher");
    const tick = await coderTick();
    fireEvent.click(tick);
    expect(save().disabled).toBe(false);
    fireEvent.click(tick);
    expect(save().disabled).toBe(true);
  });

  it("isn't drawn with the plugin left out", async () => {
    // Another plugin's part, drawn: the fills are in, so the ticks would be too.
    setUiFills([{ slot: "workerSettings", key: "desk", component: () => <p>Front desk</p> }], ["coder"]);
    lab();
    await edit("Lead");
    await screen.findByText("Front desk");
    expect(screen.queryByText("Can hand coding to")).toBeNull();
  });
});

describe("Can hand coding to, in Hire a teammate", () => {
  const fillHire = async () => {
    await open("Lead");
    fireEvent.click(screen.getAllByRole("button", { name: "Hire a teammate" })[0]!);
    fireEvent.change(await screen.findByLabelText("Teammate name"), { target: { value: "tester" } });
    fireEvent.change(screen.getByLabelText("Teammate role"), { target: { value: "Writes tests" } });
    return coderTick();
  };
  const hired = (server: ReturnType<typeof scriptedServer>) => server.rosterWrites.find((write) => write.action === "hire")?.input;

  it("is off, and a hire left alone sends no setting for it", async () => {
    const server = lab();
    expect((await fillHire()).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(hired(server)).toEqual({ id: "tester", description: "Writes tests", instructions: "" }));
  });

  it("ticked, hires with the coder on its list", async () => {
    const server = lab();
    fireEvent.click(await fillHire());
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(hired(server)).toMatchObject({ settings: { delegates: [CODER] } }));
  });
});

describe("a plugin's part of the forms", () => {
  it("is drawn with its teammate and settings, and what it stages is saved with the form's own", async () => {
    const drawn: TeammatesWorkerSettingsProps[] = [];
    const Desk = (props: TeammatesWorkerSettingsProps) => {
      drawn.push(props);
      return <button type="button" onClick={() => props.setSetting("desk", "front")}>Front desk</button>;
    };
    setUiFills([{ slot: "workerSettings", key: "desk", component: Desk }]);
    const server = lab();
    await edit("Researcher");
    fireEvent.click(await screen.findByRole("button", { name: "Front desk" }));
    expect(drawn.at(-1)).toMatchObject({ mode: "edit", workerId: "teammates.researcher", settings: { icon: "hex", desk: "front" } });
    fireEvent.change(screen.getByLabelText("Name of Researcher"), { target: { value: "Scout" } });
    fireEvent.click(save());
    await waitFor(() => expect(server.rosterWrites).toEqual([{ action: "edit", input: { id: "teammates.researcher", name: "Scout", settingsPatch: { desk: "front" } } }]));
  });
});

describe("the settings a set of ticks comes to", () => {
  const to = (start: Record<string, unknown>, ticked: string[]) => settingsForCoders(start, ["c.one", "c.two"], new Set(ticked));

  it("adds a coder to a written list, keeping who is on it", () => {
    expect(to({ delegates: ["t.scout"] }, ["c.one"])).toEqual({ delegates: ["t.scout", "c.one"], delegatesExcept: undefined });
  });

  it("takes an exception off when its coder is ticked, and keeps the others", () => {
    expect(to({ delegates: "all", delegatesExcept: ["t.scout", "c.one"] }, ["c.one", "c.two"])).toEqual({ delegates: undefined, delegatesExcept: ["t.scout"] });
    expect(to({ delegates: "all", delegatesExcept: ["t.scout"] }, ["c.one"])).toEqual({ delegates: undefined, delegatesExcept: ["t.scout", "c.two"] });
  });

  it("swaps one coder for another", () => {
    expect(to({ delegates: "all", delegatesExcept: ["c.one"] }, ["c.one"])).toEqual({ delegates: undefined, delegatesExcept: ["c.two"] });
  });
});
