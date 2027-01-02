/** The `game-design` plugin's screens, built as the page builds them, over the real host. The game itself needs a real browser, so nothing here plays one. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ComponentType, type ReactNode, useState } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import type { Game } from "../../../plugins/game-design/ui/rules";
import { callTool, closePlugins, loadScreen, type OpenedPlugin, openPlugin, say, scriptedModel } from "./example-plugin-host";

const SLUG = "game-design";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  await closePlugins();
});

type PageProps = { item?: string; openPage: (key: string, item?: string) => void };
/** The page as Workstation draws it: the open game is held outside it. */
function Opened({ Page, first }: { Page: ComponentType<PageProps>; first?: string }) {
  const [item, setItem] = useState(first);
  return <Page item={item} openPage={(_key, next) => setItem(next)} />;
}
const draw = (app: OpenedPlugin, children: ReactNode) =>
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={(input, init) => app.fetcher(input, init)}>
      {children}
    </FlowProvider>,
  );
async function openPage(options: Parameters<typeof openPlugin>[1] = {}) {
  const [app, Page] = await Promise.all([openPlugin(SLUG, options), loadScreen<PageProps>(SLUG, "games-page.tsx")]);
  draw(app, <Opened Page={Page} />);
  const stored = async () => ((await app.client().view(viewRef(SLUG, "game"), { id: "sample" } as never)).value as { game: Game }).game;
  return { app, stored };
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });

const slider = async () => within(await screen.findByRole("region", { name: "Numbers" })).getByRole("slider", { name: "Walking speed" });

describe("game-design page", () => {
  it("opens the sample, saves a tuned number as a new version, and keeps the old one", async () => {
    const { stored } = await openPage();
    fireEvent.click(await button("Try a sample game first"));
    const speed = await slider();
    const before = Number((speed as HTMLInputElement).value);
    fireEvent.change(speed, { target: { value: String(before + 40) } });
    // The sentence about it says the same number at once.
    expect(within(screen.getByRole("region", { name: "Design" })).getByText(`${before + 40} px/s`)).toBeTruthy();
    fireEvent.click(await button(/^Save as version 4$/));
    await waitFor(async () => expect((await stored()).versions).toHaveLength(4), { timeout: 5_000 });
    const [third, fourth] = (await stored()).versions.slice(-2);
    const at = (version: typeof third) => version!.dials.find((dial) => dial.name === "Walking speed")!.values;
    expect([at(third), at(fourth)]).toEqual([[before], [before + 40]]);
    expect(third!.changes.values).toEqual({});
  });

  it("shows a rewritten rule as not in the game yet, and offers to build it", async () => {
    await openPage();
    fireEvent.click(await button("Try a sample game first"));
    const design = await screen.findByRole("region", { name: "Design" });
    fireEvent.click(within(design).getAllByRole("button", { name: /^Edit/ })[0]!);
    const field = within(design).getAllByRole("textbox").at(-1)!;
    fireEvent.change(field, { target: { value: "Keep the fire burning for two nights." } });
    fireEvent.click(within(design).getByRole("button", { name: "Done" }));
    expect(await within(design).findByText(/Not in the game yet/)).toBeTruthy();
    expect(await screen.findByText(/with your rule/)).toBeTruthy();
    expect(await button("Build version 4")).toBeTruthy();
    // The game stands in the frame that gives it nothing.
    await waitFor(() => expect(document.querySelector("iframe")!.getAttribute("sandbox")).toBe("allow-scripts"));
  });

  it("keeps a half-written rule when another is opened, saves it with the draft, and lists what changed", async () => {
    const { stored } = await openPage();
    fireEvent.click(await button("Try a sample game first"));
    const design = await screen.findByRole("region", { name: "Design" });
    const edit = () => within(design).getAllByRole("button", { name: /^Edit/ });
    const field = () => within(design).getAllByRole("textbox").at(-1) as HTMLTextAreaElement;
    fireEvent.click(edit()[0]!);
    const before = field().value;
    fireEvent.change(field(), { target: { value: "Survive two nights." } });
    fireEvent.blur(field());
    fireEvent.click(edit()[0]!);
    expect(field().value).not.toBe("Survive two nights.");
    expect(await within(design).findByText("Survive two nights.")).toBeTruthy();
    // Cancel puts back what stood there when the form opened, though it was kept meanwhile.
    fireEvent.click(within(design).getByRole("button", { name: "Cancel" }));
    fireEvent.click(edit()[0]!);
    fireEvent.change(field(), { target: { value: before } });
    fireEvent.blur(field());
    fireEvent.click(within(design).getByRole("button", { name: "Cancel" }));
    expect(await within(design).findByText("Survive two nights.")).toBeTruthy();
    fireEvent.click(await button(/^Save as version 4$/));
    await waitFor(async () => expect((await stored()).versions.at(-1)!.sections[0]!.text).toBe("Survive two nights."), { timeout: 5_000 });
    fireEvent.click(await button(/^All 4/));
    expect(screen.getAllByRole("row")).toHaveLength(5);
    expect(screen.getAllByRole("row")[1]!.textContent).toMatch(/Rules: /);
  });

  it("keeps a note's words when saving it fails, and takes back a discarded draft", async () => {
    const { app } = await openPage();
    fireEvent.click(await button("Try a sample game first"));
    fireEvent.change(await slider(), { target: { value: "200" } });
    fireEvent.click(await button("Discard draft"));
    fireEvent.click(await button("Undo"));
    await waitFor(async () => expect((await slider()).getAttribute("aria-valuetext")).toBe("200 px/s"));
    const real = app.fetcher;
    app.fetcher = async () => {
      throw new TypeError("Failed to fetch");
    };
    const note = (await screen.findByLabelText("What did you notice?")) as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: "Too dark" } });
    fireEvent.click(await button("Add note"));
    expect(await screen.findByText(/didn’t confirm that change/, undefined, { timeout: 5_000 })).toBeTruthy();
    await waitFor(() => expect(note.value).toBe("Too dark"));
    app.fetcher = real;
  });

  it("asks Game Maker beside the game for the next version, and opens it from its card", async () => {
    const { resolver, calls } = scriptedModel([callTool("changeGameDesign", { game: "sample", from: "", change: "Add owls" }), say("That didn't work out.")]);
    const { stored } = await openPage({ model: resolver });
    fireEvent.click(await button("Try a sample game first"));
    await slider();
    const box = (await screen.findByPlaceholderText("What should it do differently?")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Add owls" } });
    fireEvent.click(await button("Send"));
    const card = await screen.findByRole("region", { name: "Version 4" }, { timeout: 10_000 });
    expect(await within(card).findByText("Version 4 didn’t work", undefined, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "See it" }));
    expect(await screen.findByRole("heading", { name: "Last Light, version 4" })).toBeTruthy();
    const game = await stored();
    expect(game.chat).toMatch(/^game-design-maker_sample_/);
    expect(calls[0]!.prompt).toContain("Add owls");
  });

  it("removes the sample in one press", async () => {
    await openPage();
    fireEvent.click(await button("Try a sample game first"));
    fireEvent.click(await button("All games"));
    fireEvent.click(await button("Remove sample"));
    expect(await button("Try a sample game first")).toBeTruthy();
  });

  it("opens the version a conversation's card is about, on the page, and comes back to it after a reload", async () => {
    const { app } = await openPage();
    fireEvent.click(await button("Try a sample game first"));
    await slider();
    const { game } = (await app.client().view(viewRef(SLUG, "game"), { id: "sample" } as never)).value as { game: Game };
    cleanup();
    const opened: unknown[] = [];
    const Card = await loadScreen<{ item: unknown; openPage: (...to: unknown[]) => void }>(SLUG, "game-card.tsx");
    draw(app, <Card item={{ value: { game: "sample", version: game.versions[0]!.id } }} openPage={(...to) => opened.push(to)} />);
    fireEvent.click(await button("Play and tune"));
    expect(opened).toEqual([["game-design", "sample"]]);
    for (const _ of ["opened by the card", "reloaded"]) {
      cleanup();
      draw(app, <Opened Page={await loadScreen<PageProps>(SLUG, "games-page.tsx")} first="sample" />);
      expect((await button(/^1\s*First version/)).getAttribute("aria-current")).toBe("true");
    }
  });

  it("ends a round whose last tick came back after the pause", async () => {
    await openPage();
    fireEvent.click(await button("Try a sample game first"));
    const frame = await waitFor(() => document.querySelector("iframe") ?? Promise.reject(new Error("no game yet")));
    // Stands in for the game's answers, which take a real browser.
    const answer = (game: object) => act(() => void window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { game } })));
    answer({ ready: true });
    for (let at = 0; at < 20 && screen.queryByRole("button", { name: "Play" }) === null; at++) answer({ done: true });
    fireEvent.click(await button("Play"));
    fireEvent.click(await button("Pause"));
    answer({ done: true, over: { won: true, seconds: 3 } });
    expect(await button("Play again")).toBeTruthy();
  });
});
