// @vitest-environment happy-dom
// FIX-3295.
/**
 * *Can hand coding to* is where a user says which coders a teammate can hand
 * work to, so what is ticked must be what the teammate can do: on for Lead
 * (`delegates: all`), off for Researcher and a new hire until ticked.
 * A save writes only what changed, and never the roster written out: that
 * would drop everyone hired later. Each case fails if a default tick is
 * wrong, an untick writes a list in place of an exception, a tick loses the
 * delegates a teammate already has, a save sends a setting left as it was, or
 * the section draws with the plugin left out or with no coder on the roster.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../src/components/App";
import { settingsWithTick } from "../src/lib/delegate-ticks";
import type { WorkstationWorkerSettingsProps } from "../kit.mts";
import { scriptedServer, ScriptedProvider } from "./scripted-server";
import { setUiFills } from "./ui-fills";

afterEach(() => {
  cleanup();
  setUiFills();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const CLAUDE = "teammates.claude-code";
const CODEX = "teammates.codex";

function lab(options: { shownSettings?: Record<string, string[]> } = {}) {
  const server = scriptedServer({ speed: 0.05, ...options });
  render(<ScriptedProvider server={server}><App /></ScriptedProvider>);
  return server;
}

const open = async (name: string) => {
  const entry = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-worker-name="${name}"]`) ?? screen.getAllByRole("button", { name: new RegExp(`^${name}`), hidden: true })[0];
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
const coderTick = async () => (await screen.findByRole("checkbox", { name: "Codex" })) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

describe("Can hand coding to, in Edit teammate", () => {
  it("is on for Lead, and unticking saves an exception, not the roster written out", async () => {
    const server = lab();
    await edit("Lead");
    const tick = await coderTick();
    expect(tick.checked).toBe(true);
    expect(save().disabled).toBe(true);
    fireEvent.click(tick);
    expect(tick.checked).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(server.rosterWrites).toEqual([{ action: "edit", input: { id: "teammates.chief-of-staff", settingsPatch: { delegatesExcept: [CODEX] } } }]));
    // The header follows: one coder fewer.
    await waitFor(() => expect(screen.getByTestId("context-coders").getAttribute("title")).toBe("2 of 2 coders ready"));
  });

  it("is off for Researcher, and ticking it lists the coder and counts it in the header", async () => {
    const server = lab();
    await edit("Researcher");
    const tick = await coderTick();
    expect(tick.checked).toBe(false);
    fireEvent.click(tick);
    fireEvent.click(save());
    await waitFor(() => expect(server.rosterWrites).toEqual([{ action: "edit", input: { id: "teammates.researcher", settingsPatch: { delegates: [CODEX] } } }]));
    await waitFor(() => expect(screen.getByTestId("context-coders").getAttribute("title")).toBe("0 of 1 coders ready"));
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

// FIX-3583. Without it a user has no way to let one teammate file a task for another.
describe("Can hand tasks to, in Edit teammate", () => {
  const WRITER = "teammates.writer";
  const tasksTo = async () => within(await screen.findByRole("group", { name: "Can hand tasks to" }));
  const tickOf = async (name: string) => (await tasksTo()).getByRole("checkbox", { name }) as HTMLInputElement;
  const patches = (server: ReturnType<typeof scriptedServer>) => server.rosterWrites.map((write) => (write.input as { settingsPatch: unknown }).settingsPatch);

  it("is off until ticked, and saves only the teammate ticked", async () => {
    const server = lab();
    await edit("Researcher");
    const tick = await tickOf("Writer");
    expect(tick.checked).toBe(false);
    expect(save().disabled).toBe(true);
    fireEvent.click(tick);
    fireEvent.click(save());
    await waitFor(() => expect(patches(server)).toEqual([{ delegates: [WRITER] }]));
  });

  it("lists the teammates you talk to: not itself, a coder, or one only its own lead files for", async () => {
    lab();
    await edit("Researcher");
    expect((await tasksTo()).getAllByRole("checkbox").map((box) => box.closest("label")!.textContent)).toEqual(["Lead", "Writer"]);
  });

  // Both lists write the same two settings, so one that forgot the other's tick would drop it on save.
  it("keeps a coder's tick and a teammate's, in either order", async () => {
    const server = lab();
    await edit("Researcher");
    fireEvent.click(await tickOf("Writer"));
    fireEvent.click(await coderTick());
    fireEvent.click(await tickOf("Lead"));
    fireEvent.click(await tickOf("Lead"));
    fireEvent.click(save());
    await waitFor(() => expect(patches(server)).toEqual([{ delegates: [WRITER, CODEX] }]));
  });

  it("is drawn with coding left out, since it isn't about coding", async () => {
    setUiFills([], ["coder"]);
    lab();
    await edit("Researcher");
    expect((await tickOf("Writer")).checked).toBe(false);
  });

  it("isn't drawn for a teammate on a flow of its own, which may file no task", async () => {
    setUiFills([{ slot: "workerSettings", key: "desk", component: () => <p>Front desk</p> }]);
    lab({ shownSettings: { "teammates.researcher": ["icon", "color", "model"] } });
    await edit("Researcher");
    await screen.findByText("Front desk");
    await expect(screen.findByText("Can hand tasks to", {}, { timeout: 500 })).rejects.toThrow();
  });
});

// A flow refuses a setting it doesn't declare, and the refusal takes the whole save with it.
describe("Edit teammate, for a teammate on a flow of its own", () => {
  const RESEARCHER = "teammates.researcher";
  /** The form once a plugin's part is drawn, so a part that isn't there was left out, not late. */
  const drawn = async (shownSettings: string[]) => {
    setUiFills([{ slot: "workerSettings", key: "desk", component: () => <p>Front desk</p> }]);
    lab({ shownSettings: { [RESEARCHER]: shownSettings } });
    const form = await edit("Researcher");
    await screen.findByText("Front desk");
    return form;
  };

  it("leaves out the coders when its flow takes no preferred coder, as Plugin Manager's does, and keeps the look", async () => {
    const form = await drawn(["icon", "color", "model"]);
    // The coders are drawn once the roster is read, a moment after the form.
    await expect(screen.findByText("Can hand coding to", {}, { timeout: 500 })).rejects.toThrow();
    expect(form.getByText("Look")).toBeTruthy();
    expect(form.getByRole("combobox", { name: "Model for Researcher" })).toBeTruthy();
  });

  it("leaves out the look and the model too when its flow takes neither", async () => {
    const form = await drawn([]);
    expect(form.queryByText("Look")).toBeNull();
    expect(form.queryByRole("combobox", { name: "Model for Researcher" })).toBeNull();
    expect(form.getByLabelText("Name of Researcher")).toBeTruthy();
  });
});

// FIX-3351 D3. Only a coder the teammate can hand work to can be preferred, and none is until the user says.
describe("Preferred coder, in Edit teammate", () => {
  const preferred = async () => (await screen.findByRole("combobox", { name: "Preferred coder" })) as HTMLSelectElement;
  const offered = (select: HTMLSelectElement) => [...select.options].map((option) => option.textContent);
  const saved = (server: ReturnType<typeof scriptedServer>) => server.rosterWrites.map((write) => (write.input as { settingsPatch: unknown }).settingsPatch);

  it("offers the ticked coders, starts on none, and saves the one picked", async () => {
    const server = lab();
    await edit("Lead");
    fireEvent.click(await coderTick());
    const select = await preferred();
    expect(offered(select)).toEqual(["None: it asks when several are ready", "Claude Code", "Cursor"]);
    expect(select.value).toBe("");
    fireEvent.change(select, { target: { value: CLAUDE } });
    fireEvent.click(save());
    await waitFor(() => expect(saved(server)).toEqual([{ delegatesExcept: [CODEX], preferredCoder: CLAUDE }]));
  });

  it("goes back to none", async () => {
    const server = lab();
    await edit("Lead");
    fireEvent.change(await preferred(), { target: { value: CLAUDE } });
    fireEvent.click(save());
    await waitFor(() => expect(saved(server)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Edit Lead" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Edit teammate" }));
    await waitFor(async () => expect((await preferred()).value).toBe(CLAUDE));
    fireEvent.change(await preferred(), { target: { value: "" } });
    fireEvent.click(save());
    await waitFor(() => expect(saved(server)[1]).toEqual({ preferredCoder: null }));
  });

  it("isn't offered to a teammate with no coder ticked", async () => {
    lab();
    await edit("Researcher");
    await coderTick();
    expect(screen.queryByRole("combobox", { name: "Preferred coder" })).toBeNull();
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
    await waitFor(() => expect(hired(server)).toMatchObject({ settings: { delegates: [CODEX] } }));
  });
});

describe("a plugin's part of the forms", () => {
  it("is drawn with its teammate and settings, and what it stages is saved with the form's own", async () => {
    const drawn: WorkstationWorkerSettingsProps[] = [];
    const Desk = (props: WorkstationWorkerSettingsProps) => {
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

describe("the settings a form's ticks come to", () => {
  /** Ticks and unticks in turn, each over what the ones before it staged, as the form does. */
  const after = (saved: Record<string, unknown>, ...ticks: Array<[id: string, on: boolean]>) =>
    ticks.reduce<Record<string, unknown>>((staged, [id, on]) => {
      const shown = { ...saved, ...Object.fromEntries(Object.entries(staged).filter(([, value]) => value !== undefined)) };
      return settingsWithTick(saved, shown, id, on);
    }, {});

  it("adds a worker to a written list, keeping who is on it", () => {
    expect(after({ delegates: ["t.scout"] }, ["c.one", true])).toEqual({ delegates: ["t.scout", "c.one"], delegatesExcept: undefined });
  });

  it("takes an exception off when its worker is ticked, and keeps the others", () => {
    expect(after({ delegates: "all", delegatesExcept: ["t.scout", "c.one"] }, ["c.one", true])).toEqual({ delegates: undefined, delegatesExcept: ["t.scout"] });
    expect(after({ delegates: "all", delegatesExcept: ["t.scout"] }, ["c.two", false])).toEqual({ delegates: undefined, delegatesExcept: ["t.scout", "c.two"] });
  });

  it("swaps one worker for another, in either order", () => {
    const saved = { delegates: "all", delegatesExcept: ["c.one"] };
    const swapped = { delegates: undefined, delegatesExcept: ["c.two"] };
    expect(after(saved, ["c.one", true], ["c.two", false])).toEqual(swapped);
    expect(after(saved, ["c.two", false], ["c.one", true])).toEqual(swapped);
  });

  it("has nothing to save once a tick is put back", () => {
    expect(after({ delegates: ["t.scout"] }, ["c.one", true], ["c.one", false])).toEqual({ delegates: undefined, delegatesExcept: undefined });
    expect(after({ delegates: "all" }, ["c.one", false], ["c.one", true])).toEqual({ delegates: undefined, delegatesExcept: undefined });
  });
});
