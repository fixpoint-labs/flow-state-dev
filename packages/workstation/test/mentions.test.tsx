// @vitest-environment happy-dom
/**
 * A plugin's items in the three places that offer them: the list an `@` opens in a teammate's message
 * box, a plugin screen's *Use in a conversation*, and ⌘K. The plugins' views are stood in; the real
 * ones are the goal check's (`goals/app-kit/a-plugin-item-goes-to-a-teammate`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat, type ChatProps, UseInConversation } from "../plugin-ui";
import { App } from "../src/components/App";
import { Composer } from "../src/components/Composer";
import type { WorkstationPageProps } from "../src/components/fill-props";
import { ScriptedProvider, scriptedServer } from "./scripted-server";
import { setUiFills, type TestFill } from "./ui-fills";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const NOTES: Record<string, { title: string; text: string }> = {
  n1: { title: "Pricing", text: "One plan at 12 a month." },
  n2: { title: "Price objections", text: "Studios say it costs too much." },
  n3: { title: "Writer's voice", text: "Short sentences." },
};
const DRAWINGS: Record<string, { title: string; text: string }> = { d1: { title: "Price page", text: "A page with one big number." } };
const find = (held: typeof NOTES) => ({ words }: { words: string }) =>
  Object.entries(held).flatMap(([id, { title }]) => (title.toLowerCase().includes(words.trim().toLowerCase()) ? [{ id, title }] : []));
const PAGE: TestFill = { slot: "pages", key: "notebook", title: "Notebook", fields: { icon: "table" }, component: ({ item }: WorkstationPageProps) => (
  <>
    <p>Reading {item}</p>
    {item === undefined ? null : <UseInConversation mention="notes" item={item} title={NOTES[item]!.title} />}
  </>
) };

/** The app with two plugins that offer their items, on Lead's conversation. `views` stands in for some of theirs. */
async function open(views: Record<string, unknown> = {}) {
  const lab = await started(views);
  return { lab, box: (await screen.findByLabelText("Message Lead")) as HTMLTextAreaElement };
}
async function started(views: Record<string, unknown> = {}, page = PAGE) {
  setUiFills([page], [], {
    "workstation-mentions/offered": {
      notes: { title: "Notes", page: "notebook", find: "note-finder/find", read: "note-finder/read" },
      drawings: { title: "Drawings", page: "sketchbook", find: "sketches/search", read: "sketches/open" },
    },
    "note-finder/find": find(NOTES),
    "note-finder/read": ({ id }: { id: string }) => NOTES[id],
    "sketches/search": find(DRAWINGS),
    "sketches/open": ({ id }: { id: string }) => DRAWINGS[id],
    ...views,
  });
  const lab = scriptedServer({ speed: 0.05 });
  render(<ScriptedProvider server={lab}><App /></ScriptedProvider>);
  return lab;
}
function type(box: HTMLTextAreaElement, text: string) {
  act(() => box.focus());
  fireEvent.change(box, { target: { value: text } });
  box.setSelectionRange(text.length, text.length);
  fireEvent.select(box);
}
/** What the open list offers, by group. */
const offered = () =>
  Object.fromEntries(
    within(screen.getByRole("listbox"))
      .getAllByRole("group")
      .map((group) => [document.getElementById(group.getAttribute("aria-labelledby")!)!.textContent, within(group).getAllByRole("option").map((option) => option.textContent)]),
  );
const form = (box: HTMLElement) => within(box.closest("form")!);

describe("an @ in a teammate's message box", () => {
  it("offers teammates and each plugin's items, and the picked one goes with the line as a file that opens it", async () => {
    const { lab, box } = await open();
    type(box, "Draft the mail from @pric");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Pricing", "Price objections"], Drawings: ["Price page"] }));
    type(box, "Draft the mail from @pricing");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Pricing"] }));
    fireEvent.keyDown(box, { key: "Enter" });

    // The item is a chip over the words, and its title takes the place of what was typed.
    expect(await form(box).findByRole("button", { name: "Remove Pricing" })).toBeTruthy();
    // Opening it from here would leave the box, and lose it.
    expect(form(box).queryByRole("button", { name: "Open Pricing" })).toBeNull();
    expect(box.value).toBe("Draft the mail from @Pricing ");
    expect(screen.queryByRole("listbox")).toBeNull();
    await waitFor(() => expect((form(box).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(form(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(lab.sends).toHaveLength(1));
    expect(lab.sends[0]).toMatchObject({ text: "Draft the mail from @Pricing", attachments: [{ filename: "Pricing.md", mediaType: "text/markdown", source: { page: "notebook", item: "n1", title: "Pricing" } }] });

    fireEvent.click(await within(await screen.findByRole("list", { name: "Attached files" })).findByRole("button", { name: "Open Pricing" }));
    expect(await screen.findByText("Reading n1")).toBeTruthy();
  });

  it("shows a few of each kind for a bare @, so a long team doesn't push the plugins' items out, and all that match once a letter is typed", async () => {
    await started({ "workstation-mentions/offered": { notes: { title: "Notes", page: "notebook", find: "note-finder/find", read: "note-finder/read" } } });
    cleanup();
    const team = ["Ann", "Anders", "Anja", "Anton", "Anvi", "Bo"].map((name) => ({ id: name, name }));
    render(<ScriptedProvider server={scriptedServer()}><Composer workerName="Lead" running={false} teammates={team} onStop={() => {}} onSend={async () => {}} /></ScriptedProvider>);
    const box = screen.getByLabelText("Message Lead") as HTMLTextAreaElement;
    type(box, "Ask @");
    await waitFor(() => expect(offered()).toEqual({ "Teammates · type for more": ["Ann", "Anders", "Anja"], Notes: ["Pricing", "Price objections", "Writer's voice"] }));
    type(box, "Ask @an");
    await waitFor(() => expect(offered()).toEqual({ Teammates: ["Ann", "Anders", "Anja", "Anton", "Anvi"] }));
  });

  it("shows the whole team for a bare @ when there is nothing else to offer", () => {
    const team = ["Ann", "Bo", "Cy", "Di", "Eve"].map((name) => ({ id: name, name }));
    render(<ScriptedProvider server={scriptedServer()}><Composer workerName="Lead" running={false} files={false} teammates={team} onStop={() => {}} onSend={async () => {}} /></ScriptedProvider>);
    type(screen.getByLabelText("Message Lead") as HTMLTextAreaElement, "@");
    expect(offered()).toEqual({ Teammates: ["Ann", "Bo", "Cy", "Di", "Eve"] });
  });

  it("keeps the chosen line in sight as the arrows move it", async () => {
    const { box } = await open();
    type(box, "Draft the mail from @pric");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Pricing", "Price objections"], Drawings: ["Price page"] }));
    const brought = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const last = () => (brought.mock.contexts.at(-1) as Element | undefined)?.textContent;
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(last()).toBe("Price objections");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(last()).toBe("Price page");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(last()).toBe("Pricing");
    brought.mockRestore();
  });

  it("names a teammate in plain words, and a finished name offers nothing more", async () => {
    const { lab, box } = await open();
    type(box, "Ask @wri");
    await waitFor(() => expect(offered()).toEqual({ Teammates: ["Writer"], Notes: ["Writer's voice"] }));
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("Ask @Writer ");
    type(box, "Ask @Writer ");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(lab.sends).toEqual([]);
  });

  it("still finds an item whose title goes on from a teammate's name or one already attached, and nothing else after a whole name", async () => {
    // These plugins find by more than the title.
    const { box } = await open({ "note-finder/find": () => [{ id: "n1", title: "Pricing" }, { id: "n4", title: "Writer notes" }, { id: "n5", title: "Pricing Q2" }], "sketches/search": () => [] });
    type(box, "Use @Writer no");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Writer notes"] }));
    type(box, "Use @Writer please");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    expect(screen.queryByRole("listbox")).toBeNull();

    type(box, "Use @Pricing");
    await waitFor(() => expect(offered().Notes).toContain("Pricing"));
    fireEvent.click(screen.getByRole("option", { name: "Pricing" }));
    expect(await form(box).findByRole("button", { name: "Remove Pricing" })).toBeTruthy();
    type(box, "Use @Pricing ");
    expect(screen.queryByRole("listbox")).toBeNull();
    type(box, "Use @Pricing Q");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Pricing Q2"] }));
  });

  it("starts from nothing each time the list opens, so an item deleted since isn't offered", async () => {
    let answer: (words: string) => unknown = find(NOTES) as never;
    const { box } = await open({ "note-finder/find": (input: never) => answer(input), "sketches/search": () => [] });
    type(box, "Use @pricing");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Pricing"] }));
    fireEvent.keyDown(box, { key: "Escape" });
    type(box, "Use");
    answer = () => new Promise(() => {});
    type(box, "Use @pricing");
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("leaves an @ that is only part of the line alone", async () => {
    const { box } = await open({ "note-finder/find": () => [{ id: "n9", title: "Standup" }] });
    type(box, "Meet @ 5pm");
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    expect(screen.queryByRole("listbox")).toBeNull();
    type(box, "Meet @5pm");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Standup"] }));
  });

  it("shows what there is while a plugin is slow, and leaves out one that fails", async () => {
    let answer = (_: unknown) => {};
    const { box } = await open({
      "note-finder/find": () => new Promise((done) => (answer = done)),
      "sketches/search": () => {
        throw new Error("The sketchbook is broken.");
      },
    });
    type(box, "Ask @wri");
    await waitFor(() => expect(offered()).toEqual({ Teammates: ["Writer"] }));
    await act(async () => answer([{ id: "n3", title: "Writer's voice" }]));
    await waitFor(() => expect(offered()).toEqual({ Teammates: ["Writer"], Notes: ["Writer's voice"] }));
  });
});

describe("Use in a conversation, on a plugin's own screen", () => {
  /** From the note's page, press the button and pick `name`. */
  async function use(name: RegExp) {
    fireEvent.keyDown(await screen.findByRole("button", { name: "Use in a conversation" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  }

  it("opens a recent conversation with the item in its box, over what was typed there", async () => {
    window.history.replaceState(null, "", "/?page=notebook&item=n2");
    const lab = await started();
    const session = lab.startSession("teammates.writer", "Launch mail");
    await use(/^Launch mail/);
    const box = (await screen.findByLabelText("Message Writer")) as HTMLTextAreaElement;
    expect(await form(box).findByRole("button", { name: "Remove Price objections" })).toBeTruthy();
    type(box, "Answer these");
    await waitFor(() => expect((form(box).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(form(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(lab.sends).toMatchObject([{ sessionId: session, attachments: [{ source: { page: "notebook", item: "n2", title: "Price objections" } }] }]));
  });

  it("starts a new conversation with a teammate, and sends nothing by itself", async () => {
    window.history.replaceState(null, "", "/?page=notebook&item=n1");
    const lab = await started();
    await use(/^Writer/);
    const box = (await screen.findByLabelText("Message Writer")) as HTMLTextAreaElement;
    expect(await form(box).findByRole("button", { name: "Remove Pricing" })).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("session")).not.toBe(lab.conversationOf("teammates.writer"));
    expect(new URLSearchParams(window.location.search).get("session")).toBeTruthy();
    expect(lab.sends).toEqual([]);
  });
});

describe("a plugin's own chat", () => {
  const chat = async (props: Partial<ChatProps>) => {
    window.history.replaceState(null, "", "/?page=notebook");
    await started({}, { ...PAGE, component: () => <Chat worker="teammates.writer" {...props} /> });
    return (await screen.findByLabelText("Message to Writer")) as HTMLTextAreaElement;
  };

  it("takes an item too, and is handed its file as it is handed one the user picked", async () => {
    const onSend = vi.fn<NonNullable<ChatProps["onSend"]>>().mockResolvedValue(undefined);
    const box = await chat({ onSend });
    type(box, "Use @pricing");
    await waitFor(() => expect(offered()).toEqual({ Notes: ["Pricing"] }));
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect((form(box).getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(form(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledOnce());
    const [, files, originals] = onSend.mock.calls[0]!;
    expect(files).toMatchObject([{ filename: "Pricing.md", source: { item: "n1" } }]);
    expect(await originals[0]!.text()).toBe(NOTES.n1!.text);
  });

  it("is a plain text box where an @ has nothing to offer", () => {
    const box = (teammates: readonly { id: string; name: string }[]) => {
      render(<ScriptedProvider server={scriptedServer()}><Composer workerName="Writer" running={false} files={false} teammates={teammates} onStop={() => {}} onSend={async () => {}} /></ScriptedProvider>);
      const role = screen.getByLabelText("Message Writer").getAttribute("role");
      cleanup();
      return role;
    };
    expect(box([])).toBeNull();
    expect(box([{ id: "a", name: "Ann" }])).toBe("combobox");
  });

  it("offers no items where it takes no files", async () => {
    const box = await chat({ onSend: async () => {}, files: false });
    type(box, "Use @pricing");
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("⌘K", () => {
  it("finds plugins' items beside teammates, and a pick opens the item's page and attaches nothing", async () => {
    // One the plugin finds by more than its title.
    const { box } = await open({ "sketches/search": ({ words }: { words: string }) => (words === "pric" ? [{ id: "d2", title: "Front door" }] : []) });
    fireEvent.keyDown(box, { key: "k", metaKey: true });
    const palette = within(await screen.findByRole("dialog", { name: "Switch to a teammate" }));
    const group = (name: string) => palette.queryByRole("group", { name });
    expect(group("Teammates")).toBeTruthy();
    fireEvent.change(palette.getByRole("combobox"), { target: { value: "pric" } });
    await waitFor(() => expect(within(group("Notes")!).getAllByRole("option").map((option) => option.textContent)).toEqual(["Pricing", "Price objections"]));
    await waitFor(() => expect(within(group("Drawings")!).getByRole("option").textContent).toBe("Front door"));
    expect(palette.queryByText("Nothing matches.")).toBeNull();
    fireEvent.click(palette.getByRole("option", { name: "Price objections" }));
    expect(await screen.findByText("Reading n2")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Open|Remove) / })).toBeNull();
  });

  it("leaves out a plugin that answers with something other than items, and draws the rest", async () => {
    const { box } = await open({ "sketches/search": () => [{ id: "d1" }] });
    fireEvent.keyDown(box, { key: "k", metaKey: true });
    const palette = within(await screen.findByRole("dialog", { name: "Switch to a teammate" }));
    fireEvent.change(palette.getByRole("combobox"), { target: { value: "pric" } });
    await waitFor(() => expect(within(palette.getByRole("group", { name: "Notes" })).getAllByRole("option")).toHaveLength(2));
    expect(palette.queryByRole("group", { name: "Drawings" })).toBeNull();
  });
});
