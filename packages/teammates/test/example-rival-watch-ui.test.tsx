/** The `rival-watch` example plugin's screens, built as the page builds them, over the real host and an invented rival's site. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, type ModelCall, openPlugin, say, scriptedModel } from "./example-plugin-host";
import { pricing, readerModel, serveRival, type Rival } from "./example-rival-watch-rival";

const SLUG = "rival-watch";
type Sheet = { openTeammate?: (id: string) => void };
let rival: Rival;
beforeAll(() => provideHostLibraries({}));
beforeEach(async () => {
  localStorage.clear();
  rival = await serveRival();
});
afterEach(async () => {
  cleanup();
  await closePlugins();
  await rival.close();
});

async function open(model: Pick<ReturnType<typeof readerModel>, "resolver"> = readerModel(), props: Sheet = {}) {
  const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG, { model: model.resolver }), loadScreen<Sheet>(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
  const windowOf = () =>
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={(...args) => app.fetcher(...args)}>
        <Launch />
        <Sheet {...props} />
      </FlowProvider>,
    );
  return { app, windowOf, first: within(windowOf().container) };
}
type Window = Awaited<ReturnType<typeof open>>["first"];
const SLOW = { timeout: 8_000 };
const press = (on: Window, name: string | RegExp) => fireEvent.click(on.getByRole("button", { name }));
const headline = (on: Window) => on.queryAllByRole("button", { expanded: true }).map((one) => one.querySelector(".rw-entry-what")?.textContent).find(Boolean);

async function watchTallyfern(on: Window, shows: RegExp = /^No changes yet/) {
  fireEvent.change(await on.findByLabelText("Competitor's page"), { target: { value: rival.url("/pricing") } });
  fireEvent.change(on.getByLabelText("Name"), { target: { value: "Tallyfern" } });
  press(on, "Add page");
  await on.findByText(shows, {}, SLOW);
}

describe("rival-watch screens", () => {
  it("tells the news, before and now, gets a draft from Writer, in every window", async () => {
    const openTeammate = vi.fn();
    const { first, windowOf } = await open(readerModel(), { openTeammate });
    await watchTallyfern(first);
    expect(first.getByLabelText<HTMLInputElement>("Competitor's page").value).toBe("");
    expect(first.queryByText("Sample.")).toBeNull();
    const second = within(windowOf().container);

    rival.set("/pricing", pricing({ free: false }));
    press(first, "Check now");
    await waitFor(() => expect(headline(first)).toBe("Tallyfern dropped its free plan"), SLOW);
    expect(within(first.getByRole("region", { name: "Before" })).getByText("$0").tagName).toBe("DEL");
    expect(within(first.getByRole("region", { name: "Now" })).getByText("Removed")).toBeTruthy();
    expect(first.getAllByText("1 page changed.").length).toBeGreaterThan(0);
    await waitFor(() => expect(headline(second)).toBe("Tallyfern dropped its free plan"), SLOW);

    const field = first.getByLabelText<HTMLTextAreaElement>("Request for Writer");
    expect(field.value).toBe("Write a short email to trial users saying our free plan stays.");
    // It came from the rival's page, and goes out as the user's words: the screen says both.
    expect(first.getByText("Suggested from Tallyfern's page. It goes out as your own words, so read it first.")).toBeTruthy();
    // An emptied field stays empty.
    fireEvent.change(field, { target: { value: "" } });
    expect(field.value).toBe("");
    fireEvent.change(field, { target: { value: "Write two lines for our bakers." } });
    expect(first.queryByText(/^Suggested from/)).toBeNull();
    // Nobody who can file tasks or change code is offered a request that began on a rival's page.
    expect(within(first.getByRole("region", { name: "Response" })).queryByRole("combobox")).toBeNull();
    // What will be sent can be read first.
    expect(first.getByText(/^Write two lines for our bakers\.\s+What this is about: our competitor Tallyfern changed its page/)).toBeTruthy();
    press(first, "Ask Writer for a draft");
    expect(await first.findByText("Hello bakers. Our free plan stays.", {}, SLOW)).toBeTruthy();
    expect(await second.findByText("Hello bakers. Our free plan stays.", {}, SLOW)).toBeTruthy();
    expect(document.activeElement).toBe(first.getByRole("region", { name: "Response" }));
    press(first, "Writer");
    expect(openTeammate).toHaveBeenCalledWith("teammates.writer");
  }, 60_000);

  it("plays its sample without sending anything, and one press removes it", async () => {
    const model = readerModel();
    const { first } = await open(model);
    expect(await first.findByText("Sample.")).toBeTruthy();
    expect(headline(first)).toBe("Tallyfern dropped its free plan");
    press(first, /Tallyfern raised Pro from \$15 to \$19/);
    await waitFor(() => expect(headline(first)).toBe("Tallyfern raised Pro from $15 to $19"));
    expect(first.getByText(/^Second price change since/)).toBeTruthy();
    press(first, "Ask Writer for a draft");
    expect(await first.findByText(/Your free plan is staying free/, {}, SLOW)).toBeTruthy();
    expect(model.prompts).toEqual([]);
    press(first, "Remove sample");
    expect(headline(first)).toBeUndefined();
    expect(first.getByRole("button", { name: "Show a sample" })).toBeTruthy();
  }, 60_000);

  it("finds changes by competitor and type, and copies only those", async () => {
    const { first } = await open();
    await first.findByText("Sample.");
    const copied = vi.fn(async (_text: string) => undefined);
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copied);
    try {
      fireEvent.change(first.getByLabelText("Competitor"), { target: { value: "Tallyfern" } });
      fireEvent.change(first.getByLabelText("Type"), { target: { value: "price" } });
      press(first, "Copy as Markdown");
      await waitFor(() => expect(copied).toHaveBeenCalled());
      const text = copied.mock.calls[0]![0];
      expect(text.match(/^- \*\*/gm)).toHaveLength(2);
      expect(text).toContain("  - Before: `Pro`: `$15 per user, billed monthly`\n  - Now: `Pro`: `$19 per user, billed monthly`");
      fireEvent.change(first.getByLabelText("Type"), { target: { value: "product" } });
      expect(first.getByText("No changes match these filters.")).toBeTruthy();
      expect(first.queryByRole("button", { name: "Export CSV" })).toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  }, 60_000);

  it("shows a change in the page's own words when no model could read it, and hands over only what the user wrote", async () => {
    const model = scriptedModel([say("A short note.")]);
    const { first } = await open(model);
    await watchTallyfern(first);
    rival.set("/pricing", pricing({ pro: "$24" }));
    press(first, "Check now");
    await waitFor(() => expect(headline(first)).toContain("Tallyfern changed “$19 per user"), SLOW);
    expect(await first.findByRole("button", { name: "Try again" }, SLOW)).toBeTruthy();
    const field = first.getByLabelText<HTMLTextAreaElement>("Request for Writer");
    expect(field.value).toBe("");
    expect(first.getByRole<HTMLButtonElement>("button", { name: "Ask Writer for a draft" }).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "Tell our team that Pro went up." } });
    press(first, "Ask Writer for a draft");
    expect(await first.findByText("A short note.", {}, SLOW)).toBeTruthy();
    const [sent] = model.calls as ModelCall[];
    expect(sent!.prompt).toContain("Tell our team that Pro went up.");
    expect(sent!.prompt).not.toContain("$24");
  }, 60_000);

  it("sees a handover through when saving it failed, without sending it twice", async () => {
    const { app, first } = await open();
    await watchTallyfern(first);
    rival.set("/pricing", pricing({ free: false }));
    press(first, "Check now");
    await waitFor(() => expect(headline(first)).toBe("Tallyfern dropped its free plan"), SLOW);
    // The first tries to save where it went, and the first to save the answer, are lost.
    const real = app.fetcher;
    const lost = { handed: 1, answered: 1 };
    let sent = 0;
    app.fetcher = (async (...args: Parameters<typeof real>) => {
      const body = String(args[1]?.body ?? "");
      if (body.includes('"message"')) sent += 1;
      for (const what of ["handed", "answered"] as const) if (body.includes(`"do":"${what}"`) && (lost[what] -= 1) >= 0) throw new Error("The line is down.");
      return real(...args);
    }) as typeof real;
    press(first, "Ask Writer for a draft");
    expect(await first.findByText("Hello bakers. Our free plan stays.", {}, { timeout: 20_000 })).toBeTruthy();
    expect(lost.handed).toBeLessThan(0);
    expect(lost.answered).toBeLessThan(0);
    expect(sent).toBe(1);
    await waitFor(() => expect(Object.keys(localStorage).filter((key) => key.startsWith("rival-watch.sent."))).toEqual([]));
  }, 60_000);

  it("keeps a change the model made little of within reach", async () => {
    const { first } = await open(readerModel({ matters: false }));
    await watchTallyfern(first);
    rival.set("/pricing", pricing().replace("For trying it out", "For a first look around"));
    press(first, "Check now");
    fireEvent.click(await first.findByRole("button", { name: /Tallyfern tidied its page/ }, SLOW));
    await waitFor(() => expect(headline(first)).toBe("Tallyfern tidied its page"));
  }, 60_000);

  it("says in place what is wrong with an address and with a page that lost its text", async () => {
    const { first } = await open();
    fireEvent.change(await first.findByLabelText("Competitor's page"), { target: { value: "http://10.0.0.1/" } });
    press(first, "Add page");
    expect((await first.findByRole("alert", {}, SLOW)).textContent).toContain("private network");
    await watchTallyfern(first);
    rival.set("/pricing", "<p>We will be back soon with something new, so please come and look again in a little while.</p>");
    press(first, "Check now");
    fireEvent.click(await first.findByRole("button", { name: "1 page needs a look" }, SLOW));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Pages"));
    expect(await first.findByText(/Most of this page's text is gone/, {}, SLOW)).toBeTruthy();
    expect(headline(first)).toBeUndefined();
    press(first, "Yes, the page is that short now");
    await waitFor(() => expect(headline(first)).toBeTruthy(), SLOW);

    rival.redirect("/pricing", "/other");
    press(first, "Check now");
    expect(await first.findByText(/^This address now leads to another page/, {}, SLOW)).toBeTruthy();
    expect(first.getByRole("button", { name: "Yes, compare with that page" })).toBeTruthy();
    // One press on Stop only asks: the text to compare with goes for good.
    press(first, /^Stop checking Tallyfern/);
    press(first, "Keep");
    expect(first.queryByRole("button", { name: "Stop checking" })).toBeNull();
    press(first, /^Stop checking Tallyfern/);
    press(first, "Stop checking");
    expect(await first.findByText(/Tallyfern is no longer checked/, {}, SLOW)).toBeTruthy();
  }, 60_000);

  it("as a page, keeps the open change in the address and its details beside the log", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: readerModel().resolver }), loadScreen<{ item?: string; openPage: (key: string, item?: string) => void }>(SLUG, "main-page.tsx")]);
    const visited: (string | undefined)[] = [];
    const Address = () => {
      const [item, setItem] = useState<string>();
      return <Page item={item} openPage={(key, next) => (expect(key).toBe(SLUG), visited.push(next), setItem(next))} />;
    };
    const on = within(
      render(
        <FlowProvider userId="alice" baseUrl="" fetcher={(...args) => app.fetcher(...args)}>
          <Address />
        </FlowProvider>,
      ).container,
    );
    const title = () => on.queryByRole("article")?.querySelector("h2")?.textContent;
    await on.findByText("Sample.");
    expect(title()).toBe("Tallyfern dropped its free plan");
    press(on, /Tallyfern raised Pro from/);
    expect(title()).toBe("Tallyfern raised Pro from $15 to $19");
    expect(visited).toEqual(["sample-2"]);
    press(on, "Back to all changes");
    expect(title()).toBe("Tallyfern dropped its free plan");

    // With a page and no change yet, the pages are what there is to see.
    await watchTallyfern(on, /^Says now: Free: \$0 · Pro: \$19/);
    rival.set("/pricing", pricing({ free: false }));
    press(on, "Check now");
    await waitFor(() => expect(title()).toBe("Tallyfern dropped its free plan"), SLOW);
    expect(on.queryByRole("heading", { name: "Pages" })).toBeNull();
    press(on, /^Pages/);
    expect(visited.at(-1)).toBe("pages");
    expect(on.getByRole("heading", { name: "Pages" })).toBeTruthy();
    expect(title()).toBeUndefined();
  }, 60_000);
});
