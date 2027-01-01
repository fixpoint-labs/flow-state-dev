// @vitest-environment happy-dom
/**
 * A teammate's picture. One that came with a plugin wears the plugin's icon with nothing for the
 * plugin to declare, over the bot face its file names, so its place in the list says whose it is; the
 * user's own pick wins over that, and can be taken back. A teammate that isn't a plugin's keeps its
 * bot. What a teammate is doing still shows on a picture, which has no eyes to say it with. A form
 * offers no look that would never be drawn, and the server takes no picture it would have to fetch.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { LOOK } from "../server/plugin-manager.ts";
import { App } from "../src/components/App";
import { Avatar } from "../src/components/Avatar";
import { EditForm, HireForm } from "../src/components/TeammateForms";
import { lookOf } from "../src/lib/looks";
import { scriptedServer, type ScriptedOptions } from "./scripted-server";
import { stubServer, TestProvider } from "./stub-server";

const LOGO = "data:image/svg+xml;base64,TE9HTw==";
const OWN = "data:image/webp;base64,T1dO";
const UPLOADED = "data:image/webp;base64,TkVX";
// happy-dom draws no image, so the scaling is left to a real browser.
vi.mock("../src/lib/picture-file", () => ({
  avatarFromFile: async (file: File) => {
    if (file.type !== "image/png") throw new Error("That file can't be read as a picture.");
    return UPLOADED;
  },
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
beforeEach(() => window.localStorage.clear());

const WRITER = "teammates.writer";
const FROM_PLUGIN: ScriptedOptions = { plugins: { [WRITER]: "field-crew" }, pluginIcons: { "field-crew": LOGO } };

function renderApp(options: ScriptedOptions = {}) {
  render(
    <TestProvider server={scriptedServer({ speed: 0.05, ...options })} client={stubServer({}).client}>
      <App />
    </TestProvider>,
  );
}
const entry = (name: string) => screen.getByRole("navigation", { name: "Workers" }).querySelector<HTMLElement>(`[data-worker="${name}"]`)!;
const pictureIn = (root: HTMLElement) => root.querySelector("[data-avatar] img")?.getAttribute("src");
async function edit(name: string) {
  fireEvent.contextMenu(entry(name));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
  return screen.findByRole("form", { name: `Edit ${name}` });
}
const save = (form: HTMLElement) => act(async () => void fireEvent.click(within(form).getByRole("button", { name: "Save" })));

describe("a plugin's teammate", () => {
  it("wears the plugin's icon in the list and over its conversation, and the others keep their bots", async () => {
    renderApp(FROM_PLUGIN);
    await waitFor(() => expect(pictureIn(entry("Writer"))).toBe(LOGO));
    await waitFor(() => expect(entry("Lead").querySelector<HTMLElement>("[data-avatar]")!.dataset.face).toBe("pip"));
    fireEvent.click(entry("Writer"));
    await waitFor(() => expect(screen.getByRole("main", { name: "Conversation" }).querySelector("header [data-avatar] img")?.getAttribute("src")).toBe(LOGO));
  });

  it("keeps its bot while its plugin has no icon", async () => {
    renderApp({ plugins: { [WRITER]: "field-crew" } });
    await waitFor(() => expect(entry("Writer").querySelector<HTMLElement>("[data-avatar]")!.dataset.face).toBe("tally"));
  });

  it("can be given a bot face, and then the plugin's icon back", async () => {
    renderApp(FROM_PLUGIN);
    await waitFor(() => expect(pictureIn(entry("Writer"))).toBe(LOGO));
    let form = await edit("Writer");
    expect(within(form).getByRole("radio", { name: "plugin logo" }).getAttribute("aria-checked")).toBe("true");
    // The face its file names, which was never drawn: picking it is still a change.
    fireEvent.click(within(form).getByRole("radio", { name: "tally" }));
    await save(form);
    await waitFor(() => expect(entry("Writer").querySelector<HTMLElement>("[data-avatar]")!.dataset.face).toBe("tally"));
    form = await edit("Writer");
    fireEvent.click(within(form).getByRole("radio", { name: "plugin logo" }));
    await save(form);
    await waitFor(() => expect(pictureIn(entry("Writer"))).toBe(LOGO));
  });

  it("is offered no look when its flow takes no picture, since a face picked there would never show", async () => {
    renderApp({ ...FROM_PLUGIN, shownSettings: { [WRITER]: ["icon", "color", "model"] } });
    await waitFor(() => expect(pictureIn(entry("Writer"))).toBe(LOGO));
    const form = await edit("Writer");
    expect(within(form).queryByRole("radiogroup")).toBeNull();
    expect(within(form).queryByLabelText("Picture for Writer")).toBeNull();
  });
});

describe("a picture of its own", () => {
  const upload = (who: string, type = "image/png") => act(async () => void fireEvent.change(screen.getByLabelText(`Picture for ${who}`), { target: { files: [new File(["x"], "me", { type })] } }));

  it("is saved as the avatar alone, and a face takes it off again", async () => {
    const onSave = vi.fn(async () => {});
    render(<EditForm name="Lead" current={{ icon: "pip", color: "amber", avatar: null }} onSave={onSave} onCancel={() => {}} />);
    await upload("Lead");
    expect(screen.getByRole("radio", { name: "your picture" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith({ settingsPatch: { avatar: UPLOADED } }));
    fireEvent.click(screen.getByRole("radio", { name: "pip" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("wins over the plugin's icon", () => {
    expect(lookOf({ id: "a", name: "A", avatar: OWN, logo: LOGO }).picture).toBe(OWN);
  });

  it("says why a file can't be used, and changes nothing", async () => {
    render(<EditForm name="Lead" current={{ icon: "pip", color: "amber", avatar: null }} onSave={vi.fn()} onCancel={() => {}} />);
    await upload("Lead", "text/plain");
    expect(screen.getByRole("alert").textContent).toContain("can't be read as a picture");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("can be given when hiring from blank, and taken back before the hire", async () => {
    const onHire = vi.fn(async () => {});
    render(<HireForm onHire={onHire} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Teammate name"), { target: { value: "Tester" } });
    fireEvent.change(screen.getByLabelText("Teammate role"), { target: { value: "Tests" } });
    await upload("the new teammate");
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenLastCalledWith({ id: "tester", description: "Tests", instructions: "", settings: { avatar: UPLOADED } }));
    fireEvent.click(screen.getByRole("button", { name: "Remove picture" }));
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenLastCalledWith({ id: "tester", description: "Tests", instructions: "" }));
  });

  it("stays, picked and shown, when the hire starts from another role after it, as the model and list do", async () => {
    const onHire = vi.fn(async (_hire: { settings?: Record<string, unknown> }) => {});
    render(<HireForm onHire={onHire as never} onCancel={() => {}} />);
    await upload("the new teammate");
    fireEvent.click(screen.getByRole("radio", { name: "Editor" }));
    const own = screen.getByRole("radio", { name: "your picture" });
    expect(own.getAttribute("aria-checked")).toBe("true");
    expect(pictureIn(own)).toBe(UPLOADED);
    // The role's own face is one press away, and takes the picture off the hire.
    fireEvent.click(screen.getByRole("radio", { name: "visor" }));
    fireEvent.click(screen.getByRole("button", { name: "Hire" }));
    await waitFor(() => expect(onHire).toHaveBeenCalled());
    expect(onHire.mock.calls[0]![0].settings).toMatchObject({ icon: "visor" });
    expect(onHire.mock.calls[0]![0].settings).not.toHaveProperty("avatar");
  });
});

it("marks a picture for running, needs you and queued, and leaves it plain otherwise", () => {
  const styles = (["running", "needs", "queued", "done", "idle"] as const).map((state) => {
    const { container } = render(<Avatar look={{ face: "pip", color: "teal", picture: OWN }} state={state} />);
    return container.querySelector("[data-avatar]")!.getAttribute("style") ?? "";
  });
  expect(new Set(styles.slice(0, 3)).size).toBe(3);
  expect(styles.slice(3)).toEqual(["", ""]);
});

it("takes a bounded picture or the bot, never an address the page would have to call", () => {
  const takes = (avatar: unknown) => z.object(LOOK).safeParse({ avatar }).success;
  expect([OWN, LOGO, "bot", null, undefined].map(takes)).toEqual([true, true, true, true, true]);
  expect(["https://example.com/a.png", "data:text/html;base64,T1dO", "pip", `data:image/png;base64,${"A".repeat(70_000)}`].map(takes)).toEqual([false, false, false, false]);
});
