/** Draft Review's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { type ComponentType, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { act, edit, read, reviser, SLUG, TEXT } from "./example-draft-review-host";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await closePlugins();
});
const SLOW = { timeout: 8_000 };
const button = (name: string | RegExp) => screen.findByRole("button", { name }, SLOW);
type Page = { item?: string; openPage: (key: string, item?: string) => void };
/** The page as Workstation holds it: which review is open lives outside the page. */
function Opened({ Page }: { Page: ComponentType<Page> }) {
  const [item, setItem] = useState<string>();
  return <Page item={item} openPage={(key, next) => key === SLUG && setItem(next)} />;
}

describe("draft-review screens", () => {
  it("starts with one thing to do, shows a labelled sample, and removes it in one press", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Page>(SLUG, "main-page.tsx")]);
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Opened Page={Page} />
      </FlowProvider>,
    );
    expect(await button("Paste a document")).toBeTruthy();
    fireEvent.click(await button("Show me a sample"));
    expect(await screen.findByText("Sample.")).toBeTruthy();
    expect(screen.getByText("You didn't ask for this")).toBeTruthy();
    fireEvent.click(await button("Remove sample"));
    expect(await button("Paste a document")).toBeTruthy();
    // It never reached the user's own data.
    expect(await read(app.client(), "list")).toEqual({ reviews: [] });
  });

  it("takes a comment by keyboard, sends it, shows its answer, and approves", async () => {
    const { resolver } = reviser([{ answers: [{ comment: 1, outcome: "changed", note: "Now Thursday." }], changes: [{ action: "replace", paragraph: 2, text: "It goes out on Thursday. Few people read it then.", comments: [1] }] }]);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Page>(SLUG, "main-page.tsx")]);
    const { container } = render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Opened Page={Page} />
      </FlowProvider>,
    );
    fireEvent.click(await button("Paste a document"));
    fireEvent.change(screen.getByLabelText(/Paste the document/), { target: { value: TEXT } });
    fireEvent.click(await button("Start the review"));

    const paragraph = await screen.findByRole("group", { name: "Paragraph 2 of 4" }, SLOW);
    fireEvent.keyDown(paragraph, { key: "Enter" });
    fireEvent.change(await screen.findByLabelText("Your comment"), { target: { value: "Make it Thursday" } });
    fireEvent.keyDown(screen.getByLabelText("Your comment"), { key: "Enter", ctrlKey: true });
    fireEvent.click(await button("Send 1 comment"));

    const card = await screen.findByRole("region", { name: /^Comment on/ });
    await waitFor(() => expect(within(card.isConnected ? card : screen.getByRole("region", { name: /^Comment on/ })).getByText("Now Thursday.")).toBeTruthy(), SLOW);
    expect(container.querySelector("ins")!.textContent).toBe("Thursday");
    expect(container.querySelector("del")!.textContent).toBe("Friday");
    fireEvent.click(await button("Accept"));
    fireEvent.click(await button("Approve version 2"));
    await screen.findByText(/Version 2 is approved/, undefined, SLOW);
    await waitFor(async () => expect(await read(app.client(), "list")).toMatchObject({ reviews: [{ approved: 2, version: 2 }] }), SLOW);
  });

  it("offers to save an approved review to Artifacts when the app says that plugin has a page", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Page>(SLUG, "main-page.tsx")]);
    await act(app.client(), "open", { id: "r1", text: TEXT });
    await edit(app.client(), "r1", [{ do: "approve", version: 1, text: TEXT }]);
    // The host's own answer about its pages, with this plugin's page standing in for Artifacts'. A slot the host doesn't know answers with none.
    const withArtifacts: typeof fetch = async (input, init) => {
      const answer = await app.fetcher(input, init);
      const url = String(input instanceof Request ? input.url : input);
      return /app-ui/.test(url) && /fills/.test(url) ? new Response((await answer.text()).replaceAll('"key":"draft-review"', '"key":"artifacts"'), { status: answer.status, headers: { "content-type": "application/json" } }) : answer;
    };
    const page = (fetcher: typeof fetch) => (
      <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>
        <Page item="r1" openPage={() => {}} />
      </FlowProvider>
    );
    const without = render(page(app.fetcher));
    await screen.findByText(/Version 1 is approved/, undefined, SLOW);
    expect(screen.queryByRole("button", { name: "Save to Artifacts" })).toBeNull();
    without.unmount();
    render(page(withArtifacts));
    expect(await button("Save to Artifacts")).toBeTruthy();
  });

  it("offers a review under a long reply, not a short one, and then says where it stands", async () => {
    type Props = { workerId: string; sessionId: string; replyId: string; text: string; openPage: (key: string, item?: string) => void; ReplyButton: (props: { onClick: () => void; children: React.ReactNode }) => React.ReactNode };
    const [app, Entry] = await Promise.all([openPlugin(SLUG), loadScreen<Props>(SLUG, "reply-button.tsx")]);
    const openPage = vi.fn();
    const ReplyButton: Props["ReplyButton"] = ({ onClick, children }) => <button onClick={onClick}>{children}</button>;
    const reply = (replyId: string, text: string) => <Entry workerId="teammates.writer" sessionId="none" replyId={replyId} text={text} openPage={openPage} ReplyButton={ReplyButton} />;
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        {reply("m1", `${TEXT}\n\n${"More words here. ".repeat(12)}`)}
        {reply("m2", "Sure.")}
      </FlowProvider>,
    );
    fireEvent.click(await button("Review"));
    await waitFor(() => expect(openPage).toHaveBeenCalledWith("draft-review", expect.any(String)), SLOW);
    expect(await button("In review, version 1")).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(await read(app.client(), "list")).toMatchObject({ reviews: [{ by: "Writer", source: { kind: "reply", id: "m1" } }] });
  });

  it("says beside the button when a review couldn't be started, as the app shows the button's own words only on hover", async () => {
    type Props = { workerId: string; sessionId: string; replyId: string; text: string; openPage: () => void; ReplyButton: (props: { onClick: () => void; children: React.ReactNode }) => React.ReactNode };
    const [app, Entry] = await Promise.all([openPlugin(SLUG), loadScreen<Props>(SLUG, "reply-button.tsx")]);
    const offline: typeof app.fetcher = async (input, init) => {
      if (init?.method === "POST" && String(input instanceof Request ? input.url : input).includes("/actions/open")) throw new TypeError("offline");
      return app.fetcher(input, init);
    };
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={offline}>
        <Entry workerId="teammates.writer" sessionId="none" replyId="m1" text={"More words here. ".repeat(20)} openPage={() => {}} ReplyButton={({ onClick, children }) => <button onClick={onClick}>{children}</button>} />
      </FlowProvider>,
    );
    fireEvent.click(await button("Review"));
    expect((await screen.findByRole("alert", undefined, SLOW)).textContent).toBe("That didn't work. Try again");
    expect(await button("Review")).toBeTruthy();
  });

  it("doesn't put back an undone change from an edit box left open and unchanged", async () => {
    const { resolver } = reviser([{ answers: [{ comment: 1, outcome: "changed", note: "Done." }], changes: [{ action: "replace", paragraph: 2, text: "It goes out on MONDAY. Few people read it then.", comments: [1] }] }]);
    const [app, Page] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Page>(SLUG, "main-page.tsx")]);
    const client = app.client();
    await act(client, "open", { id: "r1", text: TEXT });
    await act(client, "edit", { id: "r1", edits: [{ do: "comment", id: "c1", version: 1, span: { block: "p2", from: 15, last: "p2", to: 21 }, text: "Monday" }] });
    await act(client, "revise", { id: "r1", round: "one" });
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item="r1" openPage={() => {}} />
      </FlowProvider>,
    );
    fireEvent.keyDown(await screen.findByRole("group", { name: "Paragraph 2 of 4" }, SLOW), { key: "e" });
    await screen.findByLabelText("Edit this paragraph, as Markdown");
    fireEvent.click(await button("Undo"));
    fireEvent.keyDown(screen.getByRole("group", { name: "Paragraph 3 of 4" }), { key: "Enter" });
    await screen.findByLabelText("Your comment");
    await waitFor(async () => expect(((await read(client, "document", { id: "r1" })) as { text: string }).text).toBe(TEXT), SLOW);
  });

  it("lists the drafts beside the page: what waits for the user first, the open one marked, and a new one in one press", async () => {
    const { resolver } = reviser([{ answers: [{ comment: 1, outcome: "needs_info", note: "Which day?" }], changes: [] }]);
    const [app, Page, List] = await Promise.all([openPlugin(SLUG, { model: resolver }), loadScreen<Page>(SLUG, "main-page.tsx"), loadScreen<Pick<Page, "openPage"> & { page?: { key: string; item?: string } }>(SLUG, "main-list.tsx")]);
    const client = app.client();
    for (const [id, title] of [["r1", "Answered"], ["r2", "Done"], ["r3", "Fresh"]] as const) await act(client, "open", { id, text: `# ${title}\n\nSome words.` });
    await edit(client, "r1", [{ do: "comment", id: "c1", version: 1, span: null, text: "When?" }]);
    await act(client, "revise", { id: "r1", round: "one" });
    const { text } = await read<{ text: string }>(client, "document", { id: "r2" });
    await edit(client, "r2", [{ do: "approve", version: 1, text }]);
    function Both() {
      const [item, setItem] = useState<string>();
      const openPage = (_key: string, next?: string) => setItem(next);
      return (
        <>
          <nav><List page={{ key: SLUG, item }} openPage={openPage} /></nav>
          <main><Page item={item} openPage={openPage} /></main>
        </>
      );
    }
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Both />
      </FlowProvider>,
    );
    const list = within(screen.getByRole("navigation"));
    const page = within(screen.getByRole("main"));
    await list.findByRole("region", { name: "Waiting for you" }, SLOW);
    const shown = () => list.getAllByRole("region").map((group) => [group.getAttribute("aria-label"), ...within(group).getAllByRole("button").map((one) => one.textContent)]);
    expect(shown()).toEqual([["Waiting for you", expect.stringMatching(/^Answered1 to look at/)], ["In review", expect.stringMatching(/^FreshNot reviewed yet/)], ["Approved", expect.stringMatching(/^DoneVersion 1 approved/)]]);

    fireEvent.click(list.getByRole("button", { name: /^Fresh/ }));
    expect(list.getByRole("button", { name: /^Fresh/ }).getAttribute("aria-current")).toBe("page");
    expect(list.getByRole("button", { name: /^Done/ }).getAttribute("aria-current")).toBeNull();
    fireEvent.click(await page.findByRole("button", { name: "Delete" }, SLOW));
    fireEvent.click(page.getByRole("button", { name: "Keep" }));
    expect(document.activeElement).toBe(page.getByRole("button", { name: "Delete" }));
    fireEvent.click(page.getByRole("button", { name: "Delete" }));
    fireEvent.click(page.getByRole("button", { name: "Delete" }));
    await page.findByText("Pick a draft from the list", undefined, SLOW);
    await waitFor(() => expect(list.queryByRole("button", { name: /^Fresh/ })).toBeNull(), SLOW);

    fireEvent.click(list.getByRole("button", { name: "New draft" }));
    expect(page.getByLabelText(/Paste the document/)).toBeTruthy();
  });

  it("says a deleted review is gone", async () => {
    const [app, Page] = await Promise.all([openPlugin(SLUG), loadScreen<Page>(SLUG, "main-page.tsx")]);
    await act(app.client(), "open", { id: "r1", text: TEXT });
    await act(app.client(), "remove", { id: "r1" });
    render(
      <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
        <Page item="r1" openPage={() => {}} />
      </FlowProvider>,
    );
    expect(await screen.findByText("This review was deleted", undefined, SLOW)).toBeTruthy();
  });
});
