/** The `rival-watch` example plugin's screens, built as the page builds them, over the real host and an invented rival's site. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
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
const headline = (on: Window) => on.queryByRole("article")?.querySelector("h2")?.textContent;

async function watchTallyfern(on: Window) {
  fireEvent.change(await on.findByLabelText("A rival's page"), { target: { value: rival.url("/pricing") } });
  fireEvent.change(on.getByLabelText("Their name"), { target: { value: "Tallyfern" } });
  press(on, "Watch this page");
  await on.findByText("Nothing has changed yet", {}, SLOW);
}

describe("rival-watch screens", () => {
  it("tells the news, before and now, hands the response to Writer and shows the draft, in every window", async () => {
    const openTeammate = vi.fn();
    const { first, windowOf } = await open(readerModel(), { openTeammate });
    await watchTallyfern(first);
    expect(first.getByLabelText<HTMLInputElement>("A rival's page").value).toBe("");
    expect(first.queryByText("Sample.")).toBeNull();
    const second = within(windowOf().container);

    rival.set("/pricing", pricing({ free: false }));
    press(first, "Check now");
    await waitFor(() => expect(headline(first)).toBe("Tallyfern dropped its free plan"), SLOW);
    expect(within(first.getByRole("region", { name: "Before" })).getByText("$0").tagName).toBe("DEL");
    expect(within(first.getByRole("region", { name: "Now" })).getByText("Gone")).toBeTruthy();
    expect(first.getAllByText("1 page changed.").length).toBeGreaterThan(0);
    await waitFor(() => expect(headline(second)).toBe("Tallyfern dropped its free plan"), SLOW);

    const field = first.getByLabelText<HTMLTextAreaElement>("What to do about it");
    expect(field.value).toBe("Write a short email to trial users saying our free plan stays.");
    // It came from the rival's page, and goes out as the user's words: the screen says both.
    expect(first.getByText("Suggested from Tallyfern's page. It goes out as your own words, so read it first.")).toBeTruthy();
    // An emptied field stays empty.
    fireEvent.change(field, { target: { value: "" } });
    expect(field.value).toBe("");
    fireEvent.change(field, { target: { value: "Write two lines for our bakers." } });
    expect(first.queryByText(/^Suggested from/)).toBeNull();
    // Nobody who can file tasks or change code is offered a request that began on a rival's page.
    expect(first.queryByRole("combobox")).toBeNull();
    // What will be sent can be read first.
    expect(first.getByText(/^Write two lines for our bakers\.\s+What this is about: our competitor Tallyfern changed its page/)).toBeTruthy();
    press(first, "Hand it to Writer");
    expect(await first.findByText("Hello bakers. Our free plan stays.", {}, SLOW)).toBeTruthy();
    expect(await second.findByText("Hello bakers. Our free plan stays.", {}, SLOW)).toBeTruthy();
    expect(document.activeElement).toBe(first.getByRole("region", { name: "What to do" }));
    press(first, "Writer");
    expect(openTeammate).toHaveBeenCalledWith("teammates.writer");
  }, 60_000);

  it("plays its sample without sending anything, and one press removes it", async () => {
    const model = readerModel();
    const { first } = await open(model);
    expect(await first.findByText("Sample.")).toBeTruthy();
    expect(headline(first)).toBe("Tallyfern dropped its free plan");
    press(first, /: Tallyfern raised Pro from \$15 to \$19$/);
    await waitFor(() => expect(headline(first)).toBe("Tallyfern raised Pro from $15 to $19"));
    expect(first.getByText(/^Second price change since/)).toBeTruthy();
    press(first, "Hand it to Writer");
    expect(await first.findByText(/Your free plan is staying free/, {}, SLOW)).toBeTruthy();
    expect(model.prompts).toEqual([]);
    press(first, "Remove sample");
    expect(first.queryByRole("article")).toBeNull();
    expect(first.getByRole("button", { name: "Show me a sample" })).toBeTruthy();
  }, 60_000);

  it("shows a change in the page's own words when no model could read it, and hands over only what the user wrote", async () => {
    const model = scriptedModel([say("A short note.")]);
    const { first } = await open(model);
    await watchTallyfern(first);
    rival.set("/pricing", pricing({ pro: "$24" }));
    press(first, "Check now");
    await waitFor(() => expect(headline(first)).toContain("Tallyfern changed “$19 per user"), SLOW);
    expect(await first.findByRole("button", { name: "Try again" }, SLOW)).toBeTruthy();
    const field = first.getByLabelText<HTMLTextAreaElement>("What to do about it");
    expect(field.value).toBe("");
    expect(first.getByRole<HTMLButtonElement>("button", { name: "Hand it to Writer" }).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "Tell our team that Pro went up." } });
    press(first, "Hand it to Writer");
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
    press(first, "Hand it to Writer");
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
    fireEvent.click(await first.findByRole("button", { name: "Tallyfern tidied its page" }, SLOW));
    await waitFor(() => expect(headline(first)).toBe("Tallyfern tidied its page"));
  }, 60_000);

  it("says in place what is wrong with an address and with a page that lost its text", async () => {
    const { first } = await open();
    fireEvent.change(await first.findByLabelText("A rival's page"), { target: { value: "http://10.0.0.1/" } });
    press(first, "Watch this page");
    expect((await first.findByRole("alert", {}, SLOW)).textContent).toContain("private network");
    await watchTallyfern(first);
    rival.set("/pricing", "<p>We will be back soon with something new, so please come and look again in a little while.</p>");
    press(first, "Check now");
    fireEvent.click(await first.findByRole("button", { name: "1 page needs a look" }, SLOW));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Pages you watch"));
    expect(await first.findByText(/Most of this page's text is gone/, {}, SLOW)).toBeTruthy();
    expect(headline(first)).toBeUndefined();
    press(first, "Yes, they cut it");
    await waitFor(() => expect(headline(first)).toBeTruthy(), SLOW);
  }, 60_000);
});
