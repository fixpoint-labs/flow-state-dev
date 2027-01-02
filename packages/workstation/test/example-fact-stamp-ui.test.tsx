/** The `fact-stamp` plugin's panel, built as the page builds it, over the real host: a document a teammate wrote from a file, edited while it is watched. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { viewRef, type Client } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closeHosts, type Findings, models, openBoth, run, type Script } from "./example-fact-stamp-host";
import { callTool, closePlugins, loadScreen, say } from "./example-plugin-host";

// It reads its data again every two seconds.
vi.setConfig({ testTimeout: 30_000 });
const WAIT = { timeout: 8_000 };
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  await closeHosts();
  await closePlugins();
});

type Artifact = { id: string; title: string; versions: { n: number; key: string }[] };
type BesideProps = { artifact: Artifact; version: number; content: string; drawn: RefObject<HTMLElement | null>; ask: (text: string) => void };
const NOTES = "Pilot: 40 desks, starting April 6. Notice period is 30 days, Dana and Sam both agreed.";
const DRAFT = "The pilot starts with 40 desks. Either side can end it with 60 days' notice. Teams save a day a week.";
const SCRIPT: Script = {
  steps: [callTool("readProjectSource", { path: "notes.md" }), say(DRAFT)],
  find: (question): Findings => {
    const source = Number(/<source number="(\d+)"[^>]*title="notes.md"/.exec(question)?.[1] ?? 1);
    return [...question.matchAll(/<sentence number="(\d+)"[^>]*>([^<]*)/g)].flatMap(([, number, words]) => {
      const fact = /40 desks|\d+ days' notice|Teams save a day a week/.exec(words!)?.[0];
      if (fact === undefined) return [];
      return [{ sentence: Number(number), fact, passages: fact.startsWith("Teams") ? [] : [{ source, words: fact.includes("notice") ? "Notice period is 30 days" : "Pilot: 40 desks" }] }];
    });
  },
  rule: (claim) => (claim.includes("60") ? { verdict: "contradicts", why: "They agreed on 30 days.", swaps: [{ wrong: "60", right: "30" }] } : { verdict: "supports", why: "The notes say the same.", swaps: [] }),
};

const WRITER = "teammates.writer";
/** Writer reads the notes and answers with a draft, which the user saves to Artifacts. */
async function written(client: Client): Promise<{ sessionId: string; id: string }> {
  const writer = ((await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[]).find((one) => one.id === WRITER)!;
  const sessionId = "pilot-talk";
  await client.flow(writer.flow).createSession({ sessionId, state: { workerId: writer.id } });
  const done = await (await client.flow(writer.flow).send("respond", { message: "Sum up the pilot from notes.md" }, { sessionId })).result({ pollMs: 50 });
  if (done.status !== "completed") throw new Error(JSON.stringify(done.error));
  const { id } = await run<{ id: string }>(client, "artifacts", "save", { title: "Pilot summary", kind: "document", content: DRAFT, note: "", by: WRITER, session: sessionId });
  return { sessionId, id };
}
const one = async (client: Client, id: string) => ((await client.view(viewRef("artifacts", "one"), { id } as never)).value as { artifact: Artifact }).artifact;
const textOf = async (client: Client, artifact: Artifact) => ((await client.view(viewRef("artifacts", "content"), { key: artifact.versions.at(-1)!.key } as never)).value as { text: string }).text;

async function opened(script = SCRIPT) {
  const { resolver, asked } = models(script);
  const { client, fetcher } = await openBoth(resolver, { "notes.md": NOTES });
  const { sessionId, id } = await written(client);
  const over = (children: ReactNode) => <FlowProvider userId="alice" baseUrl="" fetcher={fetcher}>{children}</FlowProvider>;
  return { client, asked, sessionId, id, over };
}
/** Artifacts' own page, as far as the panel knows it: the newest version, read again and again. */
function Viewer({ client, id, Beside, ask }: { client: Client; id: string; Beside: (props: BesideProps) => ReactNode; ask: (text: string) => void }) {
  const [shown, setShown] = useState<{ artifact: Artifact; content: string }>();
  useEffect(() => {
    const read = async () => {
      const artifact = await one(client, id);
      setShown({ artifact, content: await textOf(client, artifact) });
    };
    void read();
    const timer = setInterval(() => void read(), 500);
    return () => clearInterval(timer);
  }, [client, id]);
  return shown === undefined ? null : <Beside {...shown} version={shown.artifact.versions.at(-1)!.n} drawn={{ current: null }} ask={ask} />;
}
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }, WAIT));

describe("fact-stamp panel", () => {
  it("checks a document while it is open, puts a wrong fact right as a new version, and checks that", async () => {
    const [{ client, asked, id, over }, Beside] = await Promise.all([opened(), loadScreen<BesideProps>("fact-stamp", "beside.tsx")]);
    const requests: string[] = [];
    render(over(<Viewer client={client} id={id} Beside={Beside as never} ask={(text) => requests.push(text)} />));
    expect((await screen.findAllByText("1 disputed, 1 without a source, 1 backed", {}, WAIT)).length).toBeGreaterThan(0);
    // The file Writer read is what it was checked against, and what the user asked for.
    expect(asked[0]!.prompt).toContain(NOTES);
    expect(asked[0]!.prompt).toContain("Sum up the pilot from notes.md");

    await press(/60 days' notice/);
    expect(await screen.findByText("Notice period is 30 days")).toBeTruthy();
    expect(await screen.findByText(/In the document from the start, by Writer/)).toBeTruthy();
    await press("Correct it");
    expect((await screen.findAllByText("1 without a source, 2 backed", {}, WAIT)).length).toBeGreaterThan(0);
    const artifact = (await one(client, id)) as Artifact & { versions: { note: string }[] };
    expect(await textOf(client, artifact)).toBe(DRAFT.replace("60 days", "30 days"));
    expect(artifact.versions.at(-1)).toMatchObject({ n: 2, note: "Corrected “60” to “30”, from notes.md" });

    // Where the rest came from, and the version it came in with.
    await press(/notes\.md 2 facts/);
    await press(/30 days' notice/);
    expect(await screen.findByText(/New in version 2, by you\. Before, it said “Either side can end it with 60 days' notice\.”/)).toBeTruthy();

    await press(/Teams save a day/);
    await press("Ask Maker");
    expect(requests).toEqual([expect.stringContaining("“Teams save a day a week” has no source.")]);
    await press("Keep as is");
    fireEvent.change(screen.getByRole("textbox", { name: "What it rests on" }), { target: { value: "Our own survey" } });
    await press("Keep it");
    expect((await screen.findAllByText("2 backed, 1 kept by you", {}, WAIT)).length).toBeGreaterThan(0);
  });

  it("counts what the user said where a task was filed and on Artifacts' page, and never what one teammate wrote to another", async () => {
    const [{ client, asked, id, over }, Beside] = await Promise.all([opened({ ...SCRIPT, steps: [...SCRIPT.steps!, say("I hand it to Writer."), say("Done."), say("Done.")] }), loadScreen<BesideProps>("fact-stamp", "beside.tsx")]);
    const LEAD = "teammates.chief-of-staff";
    const lead = client.flow(((await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[]).find((one) => one.id === LEAD)!.flow);
    /** A task for Writer, once it ran: the conversation it ran in. */
    const ran = async (sessionId: string, task: Record<string, unknown>) => {
      await (await lead.send("createTask_tasks", { ...task, assignee: WRITER, resultTo: "conversation" }, { sessionId })).result({ pollMs: 50 });
      return waitFor(async () => {
        const { tasks } = (await client.view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: { title: string; status: string; run: { sessionId: string } | null }[] };
        const done = tasks.find((one) => one.title === task.title && one.status === "done");
        return done!.run!.sessionId;
      }, WAIT);
    };
    await lead.createSession({ sessionId: "lead-talk", state: { workerId: LEAD } });
    await (await lead.send("respond", { message: "Have a pilot summary written. We serve 120 harbors." }, { sessionId: "lead-talk" })).result({ pollMs: 50 });
    const handed = await ran("lead-talk", { title: "Summary", goal: "Write it, and say we serve 900 harbors." });
    await lead.createSession({ sessionId: "page-talk", state: { workerId: LEAD } });
    const asking = await ran("page-talk", { title: "Say that it costs $18", goal: `Change artifact ${id}, starting from its newest version, 1:\n\nSay that it costs $18 a desk`, labels: [`artifacts:${id}`] });
    for (const [content, session] of [[`${DRAFT} Thanks.`, handed], [DRAFT, asking]]) expect(await run(client, "artifacts", "save", { artifact: id, title: "", kind: "document", content, note: "", by: WRITER, session })).toMatchObject({ ok: true });

    render(over(<Viewer client={client} id={id} Beside={Beside as never} ask={() => undefined} />));
    expect((await screen.findAllByText("1 disputed, 1 without a source, 1 backed", {}, WAIT)).length).toBeGreaterThan(0);
    expect(asked[0]!.prompt).toContain("We serve 120 harbors.");
    expect(asked[0]!.prompt).toContain("Say that it costs $18 a desk");
    expect(asked[0]!.prompt).not.toContain("900 harbors");
    expect(asked[0]!.prompt).not.toContain("Change artifact");
  });

  it("never puts a correction over somebody's newer version", async () => {
    const [{ client, id, over }, Beside] = await Promise.all([opened(), loadScreen<BesideProps>("fact-stamp", "beside.tsx")]);
    const artifact = await one(client, id);
    render(over(<Beside artifact={artifact} version={1} content={DRAFT} drawn={{ current: null }} ask={() => undefined} />));
    await press(/60 days' notice/);
    await run(client, "artifacts", "save", { artifact: id, title: "", kind: "document", content: "Somebody else's work.", note: "" });
    await press("Correct it");
    expect((await screen.findByRole("alert")).textContent).toContain("someone saved it meanwhile");
    expect(await textOf(client, await one(client, id))).toBe("Somebody else's work.");
  });

  it("lists a conversation's facts beside it, each opening in a sheet where it can be put right", async () => {
    type Open = (key: string, item?: string) => void;
    type Tab = { sessionId: string; openPage: Open; SheetItem: (props: { sheet: string; item: string; children: ReactNode }) => ReactNode };
    const [{ client, sessionId, id, over }, Tab, Sheet] = await Promise.all([opened(), loadScreen<Tab>("fact-stamp", "conversation-tab.tsx"), loadScreen<{ item?: string; openPage: Open }>("fact-stamp", "fact-sheet.tsx")]);
    // Workstation's own card opens the sheet; this one only says which.
    const sheets: string[][] = [];
    const SheetItem: Tab["SheetItem"] = ({ sheet, item, children }) => <button type="button" onClick={() => sheets.push([sheet, item])}>{children}</button>;
    const went: unknown[] = [];
    const { rerender } = render(over(<Tab sessionId={sessionId} openPage={(...to) => went.push(to)} SheetItem={SheetItem} />));
    const list = await screen.findByRole("list", { name: "Facts to look at" }, WAIT);
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2), WAIT);
    await press("Open the document");
    expect(went).toEqual([["artifacts", id]]);
    await press(/60 days' notice/);
    expect(sheets).toEqual([["fact-stamp/fact", expect.stringMatching(new RegExp(`^${id}/.`))]]);
    // The details are in the sheet, never in the list.
    expect(screen.queryByText("Notice period is 30 days")).toBeNull();
    const item = sheets[0]![1]!;
    const both = (of: string) => over(<><Tab sessionId={sessionId} openPage={() => undefined} SheetItem={SheetItem} /><Sheet item={of} openPage={() => undefined} /></>);
    rerender(both(item));
    expect(await screen.findByText("Notice period is 30 days", {}, WAIT)).toBeTruthy();
    await press("Correct it");
    expect(await screen.findByText(/Corrected\. The document now says/, {}, WAIT)).toBeTruthy();
    expect(await textOf(client, await one(client, id))).toBe(DRAFT.replace("60 days", "30 days"));
    // The tab checks the new version, where the old fact no longer stands.
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Facts to look at" })).getAllByRole("listitem")).toHaveLength(1), WAIT);
    rerender(over(<Sheet item={item} openPage={() => undefined} />));
    expect(await screen.findByText("The document doesn’t say this any more.", {}, WAIT)).toBeTruthy();
    rerender(over(<Sheet item="a-gone/f1" openPage={() => undefined} />));
    expect(await screen.findByText(/isn’t in Artifacts any more/, {}, WAIT)).toBeTruthy();
    rerender(over(<Tab sessionId="another" openPage={() => undefined} SheetItem={SheetItem} />));
    expect(await screen.findByText(/No document came out of this conversation yet/)).toBeTruthy();
  });

  it("never says a new fact is gone because the sheet was last open before it came in", async () => {
    const [{ client, id, over }, Sheet] = await Promise.all([opened(), loadScreen<{ item?: string; openPage: () => void }>("fact-stamp", "fact-sheet.tsx")]);
    const check = async (n: number, content: string) => {
      const materials = [{ how: "file", title: "notes.md", at: "notes.md", text: NOTES }];
      await run(client, "fact-stamp", "check", { document: id, n, content, materials, writer: "intent/chat" });
      return ((await client.view(viewRef("fact-stamp", "sheet"), { document: id } as never)).value as { facts: { id: string; says: string }[] }).facts;
    };
    const sheet = (fact?: { id: string }) => over(fact === undefined ? null : <Sheet item={`${id}/${fact.id}`} openPage={() => undefined} />);
    const first = await check(1, DRAFT);
    const { container, rerender } = render(sheet(first.find((one) => one.says === "40 desks")));
    expect(await screen.findByText("Pilot: 40 desks", {}, WAIT)).toBeTruthy();
    rerender(sheet());
    const longer = `${DRAFT} Sam wants 90 days' notice.`;
    await run(client, "artifacts", "save", { artifact: id, title: "", kind: "document", content: longer, note: "" });
    const added = (await check(2, longer)).find((one) => one.says === "90 days' notice")!;
    const drawn: string[] = [];
    const watch = new MutationObserver(() => drawn.push(container.textContent ?? ""));
    watch.observe(container, { childList: true, subtree: true, characterData: true });
    rerender(sheet(added));
    drawn.push(container.textContent ?? "");
    expect(await screen.findByText("90 days' notice", {}, WAIT)).toBeTruthy();
    watch.disconnect();
    expect(drawn.filter((text) => text.includes("any more"))).toEqual([]);
  });

  it("asks before it takes on a long document, and doesn't try again by itself after a failure", async () => {
    let down = true;
    const [{ client, asked, id, over }, Beside] = await Promise.all([opened({ ...SCRIPT, find: (question) => (down ? new Error("busy") : SCRIPT.find!(question)) }), loadScreen<BesideProps>("fact-stamp", "beside.tsx")]);
    const long = Array.from({ length: 70 }, (_, i) => `Team ${i + 1} has 40 desks.`).join(" ");
    await run(client, "artifacts", "save", { artifact: id, title: "", kind: "document", content: long, note: "" });
    render(over(<Viewer client={client} id={id} Beside={Beside as never} ask={() => undefined} />));
    expect(await screen.findByText(/This document has 70 sentences/, {}, WAIT)).toBeTruthy();
    expect(asked).toEqual([]);
    await press("Check them");
    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toMatch(/didn't answer\. .*busy/);
    const sofar = asked.length;
    await new Promise((done) => setTimeout(done, 3_000));
    expect(asked).toHaveLength(sofar);
    down = false;
    await press("Try again");
    expect((await screen.findAllByText("70 backed", {}, { timeout: 15_000 })).length).toBeGreaterThan(0);
  });
});
