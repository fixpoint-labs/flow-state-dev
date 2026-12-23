/** The `artifacts` plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { callTool, closePlugins, loadScreen, openPlugin, say, scriptedModel, type OpenedPlugin } from "./example-plugin-host";

const SLUG = "artifacts";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});

const over = (app: OpenedPlugin, children: ReactNode) => (
  <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
    {children}
  </FlowProvider>
);
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

describe("artifacts screens", () => {
  it("starts empty, shows a labelled sample, and removes it in one press", async () => {
    const [app, Sheet, Launch] = await Promise.all([openPlugin(SLUG), loadScreen(SLUG, "main-sheet.tsx"), loadScreen(SLUG, "launch.tsx")]);
    render(over(app, <><Launch /><Sheet /></>));
    await press("Show me a sample");
    expect(await screen.findByText("Sample.")).toBeTruthy();
    // The row reads for itself, so it follows within one poll.
    await waitFor(() => expect(screen.getByText("Showing a sample")).toBeTruthy(), { timeout: 5_000 });
    await press("Remove sample");
    expect(await screen.findByRole("button", { name: "Ask for something" })).toBeTruthy();
  });

  it("keeps a reply, has Maker change it, shows what changed, and goes back", async () => {
    const steps = [callTool("saveArtifact", { artifact: "", kind: "document", title: "", note: "", content: "" })];
    const { resolver } = scriptedModel(steps);
    type Reply = { workerId: string; sessionId: string; replyId: string; text: string; openSheet: (key: string, id?: string) => void; ReplyButton: (props: { onClick: () => void; children: ReactNode }) => ReactNode };
    const [app, Keep, Sheet] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Reply>(SLUG, "keep-button.tsx"), loadScreen<{ item?: string }>(SLUG, "main-sheet.tsx")]);
    let opened: string | undefined;
    const reply = { workerId: "teammates.writer", sessionId: "s-1", openSheet: (_key: string, id?: string) => void (opened = id), ReplyButton: ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button onClick={onClick}>{children}</button> };
    const first = render(over(app, <Keep {...reply} replyId="r-1" text={"# Launch plan\n\nWe launch on 14 April."} />));
    await press("Save to Artifacts");
    await press("Open in Artifacts");
    expect(opened).toMatch(/^a-/);
    first.unmount();

    steps.splice(0, 1, callTool("saveArtifact", { artifact: opened!, kind: "document", title: "", note: "Moved the launch", content: "# Launch plan\n\nWe launch on 21 April." }), say("Moved it by a week."));
    render(over(app, <Sheet item={opened} />));
    fireEvent.change(await screen.findByRole("textbox", { name: "Ask for a change" }), { target: { value: "A week later" } });
    await press("Send to Maker");
    expect(await screen.findByText("Moved it by a week.", {}, { timeout: 10_000 })).toBeTruthy();
    expect(await screen.findByText("Moved the launch", {}, { timeout: 5_000 })).toBeTruthy();

    await press("Compare");
    expect(await screen.findByText("1 changed")).toBeTruthy();
    expect(document.querySelector("del")!.textContent).toContain("14");
    expect(document.querySelector("ins")!.textContent).toContain("21");
    await press("Done");

    fireEvent.change(screen.getByRole("combobox", { name: "Version" }), { target: { value: "1" } });
    await press("Make it the newest");
    await waitFor(() => expect(within(screen.getByRole("combobox", { name: "Version" })).getAllByRole("option")).toHaveLength(3), { timeout: 5_000 });
    expect(await screen.findByText(/14 April/)).toBeTruthy();
  });

  it("opens what the address names on its page, with every version beside it", async () => {
    type Page = { item?: string; openPage: (key: string, item?: string) => void };
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Page>(SLUG, "main-page.tsx")]);
    const went: unknown[] = [];
    const page = (item?: string) => over(app, <Page item={item} openPage={(...to) => void went.push(to)} />);
    const { rerender } = render(page());
    await press("Show me a sample");
    await press(/Spring launch brief/);
    expect(went).toEqual([["artifacts", expect.any(String)]]);
    rerender(page((went[0] as [string, string])[1]));
    const versions = await screen.findByRole("complementary", { name: "Changes and versions" });
    fireEvent.click(within(versions).getByRole("button", { name: /^Version 1/ }));
    expect(await screen.findByText("This is an older version. The newest is version 3.")).toBeTruthy();
    await press(/All artifacts/);
    expect(went[1]).toEqual(["artifacts", undefined]);
  });

  it("offers a second reply as the next version, and nothing under a short answer", async () => {
    type Reply = { workerId: string; sessionId: string; replyId: string; text: string; openSheet: () => void; ReplyButton: (props: { onClick: () => void; children: ReactNode }) => ReactNode };
    const [app, Keep] = await Promise.all([openPlugin(SLUG), loadScreen<Reply>(SLUG, "keep-button.tsx")]);
    const reply = { workerId: "teammates.writer", sessionId: "s-1", openSheet: () => undefined, ReplyButton: ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button onClick={onClick}>{children}</button> };
    render(over(app, <><Keep {...reply} replyId="r-1" text="# Plan" /><hr /><Keep {...reply} replyId="r-2" text="Yes." /></>));
    await press("Save to Artifacts");
    await screen.findByRole("button", { name: "Open in Artifacts" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    cleanup();
    render(over(app, <Keep {...reply} replyId="r-3" text="# Plan, again" />));
    expect(await screen.findByRole("button", { name: "Save as version 2 of “Plan”" })).toBeTruthy();
  });
});
