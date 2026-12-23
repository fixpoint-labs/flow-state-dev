/** The `game-design` plugin's screens, built as the page builds them, over the real host. The game itself needs a real browser, so nothing here plays one. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { viewRef } from "@flow-state-dev/client";
import { FlowProvider } from "@flow-state-dev/react";
import type { Game } from "../../../plugins/game-design/ui/rules";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

const SLUG = "game-design";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

type PageProps = { item?: string; openPage: (key: string, item?: string) => void };
async function openPage() {
  const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<PageProps>(SLUG, "games-page.tsx")]);
  function Host() {
    const [item, setItem] = useState<string>();
    return <Page item={item} openPage={(_key, next) => setItem(next)} />;
  }
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Host />
    </FlowProvider>,
  );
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
    fireEvent.click(within(design).getByRole("button", { name: "Keep" }));
    expect(await within(design).findByText(/Not in the game yet/)).toBeTruthy();
    expect(await button("Build the new rules")).toBeTruthy();
  });

  it("removes the sample in one press", async () => {
    await openPage();
    fireEvent.click(await button("Try a sample game first"));
    fireEvent.click(await button("All games"));
    fireEvent.click(await button("Remove sample"));
    expect(await button("Try a sample game first")).toBeTruthy();
  });

  it("opens a game from the sheet where Teammates has no pages", async () => {
    const [app, Sheet] = await Promise.all([openPlugin(SLUG), loadScreen(SLUG, "games-sheet.tsx")]);
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Sheet />
      </FlowProvider>,
    );
    fireEvent.click(await button("Try a sample game first"));
    expect(await slider()).toBeTruthy();
    fireEvent.click(await button("Exit full window"));
    expect(await button(/^Last Light/)).toBeTruthy();
  });
});
