/** The `music-studio` example plugin's screens, built as the page builds them, over the real host. Nothing plays here: this DOM has no sound. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentType, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, type OpenedPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "music-studio";
beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(FSDEV|WORKSTATION)_|_API_KEY$/.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv("OPENAI_API_KEY", "made-up");
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
  vi.unstubAllEnvs();
});

type Props = { item?: string; openPage: (key: string, item?: string) => void };
async function open(app: OpenedPlugin) {
  const Page = (await loadScreen(SLUG, "main-page.tsx")) as unknown as ComponentType<Props>;
  function Host() {
    const [item, setItem] = useState<string>();
    return <Page item={item} openPage={(_key, next) => setItem(next)} />;
  }
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Host />
    </FlowProvider>,
  );
}
const button = (name: string | RegExp) => screen.findByRole("button", { name }, { timeout: 5_000 });

describe("music-studio screens", () => {
  it("starts empty, shows a labelled sample with its sketch, and removes it in one press", async () => {
    await open(await openPlugin(SLUG));
    fireEvent.click(await button("Show me a sample"));
    expect(await screen.findByText("Sample.", {}, { timeout: 5_000 })).toBeTruthy();
    expect(await button(/^Sketch 1/)).toBeTruthy();
    expect(screen.getByLabelText("Name of the song")).toHaveProperty("value", "Last Ferry Home");
    fireEvent.click(await button("Remove sample"));
    expect(await button("Show me a sample")).toBeTruthy();
  });

  it("sends the idea to Producer and shows the plan it writes, which the user then changes by hand", async () => {
    const section = { id: "", name: "Hook", bars: 8, chords: "Am F C G", feel: "", energy: 4, lyrics: "Fresh bread, good day" };
    const plan = { style: "happy ukulele", avoid: "", vocals: "a small choir", tempo: 120, beats: 4, key: "A minor", sections: [section] };
    const { resolver, calls } = scriptedModel([callTool("writeSongPlan", { title: "Good Day", edition: 1, plan }), say("A tiny choir sells bread.")]);
    await open(await openPlugin(SLUG, { model: resolver }));
    fireEvent.change(await screen.findByLabelText("What do you want to hear?"), { target: { value: "A jingle for a bakery" } });
    fireEvent.click(await button("Plan it with Producer"));
    expect(await screen.findByDisplayValue("happy ukulele", {}, { timeout: 8_000 })).toBeTruthy();
    expect(await screen.findByText("A tiny choir sells bread.", {}, { timeout: 5_000 })).toBeTruthy();
    expect(calls[0]!.prompt).toContain("A jingle for a bakery");
    // Its sketch came by itself.
    expect(await button(/^Sketch 1/)).toBeTruthy();
    expect(screen.getByLabelText("Name of the song")).toHaveProperty("value", "Good Day");

    const tempo = screen.getByLabelText("Tempo");
    fireEvent.change(tempo, { target: { value: "400" } });
    fireEvent.blur(tempo);
    expect(await screen.findByText("The tempo goes from 50 to 200.")).toBeTruthy();
    fireEvent.change(tempo, { target: { value: "60" } });
    fireEvent.blur(tempo);
    // Twice as slow, twice as long, and so is the price.
    expect(await screen.findByText("The whole song, 0:32")).toBeTruthy();
    expect(screen.getByText("$0.08")).toBeTruthy();
    // So does one of a change by hand, and it is the one shown.
    expect((await button(/^Sketch 2/)).getAttribute("aria-current")).toBe("true");
    expect(await button(/^Sketch 1/)).toBeTruthy();
    fireEvent.click(await button("Undo last change"));
    expect(await screen.findByText("The whole song, 0:16")).toBeTruthy();
  }, 30_000);

  it("starts a song from an idea, with its kind, and never cuts off what is typed", async () => {
    const { resolver, calls } = scriptedModel([say("On it.")]);
    await open(await openPlugin(SLUG, { model: resolver }));
    fireEvent.click(await button("Music to work to"));
    expect(screen.getByRole("button", { name: "Instrumental" }).getAttribute("aria-pressed")).toBe("true");
    const box = screen.getByLabelText("What do you want to hear?") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(box);
    const idea = box.value;
    fireEvent.change(box, { target: { value: "la ".repeat(4_000) } });
    // All of it stays to be shortened, and it says by how much.
    expect(box.value).toHaveLength(12_000);
    expect(screen.getByText(/characters too long/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Plan it with Producer" })).toHaveProperty("disabled", true);
    fireEvent.change(box, { target: { value: idea } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("On it.", {}, { timeout: 8_000 })).toBeTruthy();
    expect(calls[0]!.prompt).toContain("piano and soft drums");
    expect(calls[0]!.prompt).toContain("Make it an instrumental: nobody sings.");
    fireEvent.click(await button("‹ All songs"));
    expect(await button(/^Calm music for working/)).toBeTruthy();
    // Nothing to play yet.
    expect(screen.queryByRole("button", { name: /^Play / })).toBeNull();
  }, 20_000);

  it("says which song Producer asks about, and leaves no question behind when the song goes", async () => {
    const { resolver } = scriptedModel([callTool("askUser", { questions: [{ kind: "question", prompt: "Who is it for?" }] })]);
    const app = await openPlugin(SLUG, { model: resolver });
    await open(app);
    fireEvent.change(await screen.findByLabelText("What do you want to hear?"), { target: { value: "A birthday song" } });
    fireEvent.click(await button("Plan it with Producer"));
    expect(await screen.findByText("Who is it for?", {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(await button("‹ All songs"));
    expect(await screen.findByText("Producer asks you", {}, { timeout: 5_000 })).toBeTruthy();

    const waits = async () => ((await app.client().view(viewRef("workforce-roster", "inbox"))).value as { items: unknown[] }).items.length;
    expect(await waits()).toBe(1);
    fireEvent.click(await button(/^A birthday song.*No plan yet/));
    fireEvent.click(await button("Delete song"));
    fireEvent.click(await button("Delete it and its takes?"));
    expect(await button("Show me a sample")).toBeTruthy();
    // The tab would count it for good otherwise: Producer is on no list, so nothing else opens that conversation.
    await waitFor(async () => expect(await waits()).toBe(0), { timeout: 5_000 });
  }, 30_000);

  it("offers only what can be made, and says why not", async () => {
    await open(await openPlugin(SLUG));
    fireEvent.click(await button("Write the plan by hand"));
    await screen.findByRole("form", { name: "Make a take" }, { timeout: 5_000 });
    fireEvent.click(screen.getByLabelText(/Google Lyria 4/));
    expect(await screen.findByText(/Google Lyria 4 needs a key, OPENROUTER_API_KEY/, {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make a take for $0.10" })).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByLabelText(/^Sketch/));
    fireEvent.click(screen.getByRole("button", { name: "Make a sketch" }));
    expect(await button(/^Sketch 1/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText("0:57, free")).toBeTruthy());
  }, 20_000);
});
