/** The `models-gallery` example plugin's screens, built as the page builds them, over the real host. */
import "./example-plugin-dom"; // First: the DOM testing-library looks for.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { provideHostLibraries } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";
import { closePlugins, loadScreen, openPlugin } from "./example-plugin-host";

const SLUG = "models-gallery";
beforeAll(() => provideHostLibraries({}));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await closePlugins();
});

const model = (id: string, name: string, score: number, price: string) => ({
  id,
  name,
  created: Date.parse("2026-06-01") / 1000,
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  pricing: { prompt: price, completion: price },
  supported_parameters: ["tools"],
  benchmarks: { artificial_analysis: { intelligence_index: score } },
});
const LIST = { data: [model("openai/gpt-6-luna", "OpenAI: GPT-6 Luna", 24, "0.0000001"), model("google/gemini-3.1-pro", "Google: Gemini 3.1 Pro", 65, "0.000004"), model("x/plain", "X: Plain", 20, "0.000004")] };

type Props = { item?: string; openPage: (key: string, item?: string) => void };
async function openGallery(answer: (url: string) => Response, models?: readonly string[]) {
  // Only the public lists go out: the page itself talks to the host in this process.
  const out = vi.fn(async (url: string) => answer(String(url)));
  vi.stubGlobal("fetch", out);
  const [app, Page] = await Promise.all([openPlugin(SLUG, { models }), loadScreen<Props>(SLUG, "main-page.tsx")]);
  function Window() {
    const [item, setItem] = useState<string>();
    return <Page item={item} openPage={(_key, next) => setItem(next)} />;
  }
  render(
    <FlowProvider userId="alice" baseUrl="" fetcher={app.fetcher}>
      <Window />
    </FlowProvider>,
  );
  return { app, out };
}

describe("models-gallery screens", () => {
  it("fetches the list by itself, features what is missing with why, and opens one", async () => {
    for (const name of Object.keys(process.env)) if (/_API_KEY$/.test(name)) vi.stubEnv(name, "");
    await openGallery(() => Response.json(LIST));
    const cards = await screen.findByRole("list", { name: "Worth trying" }, { timeout: 5_000 });
    expect(within(cards).getByText("Highest overall score of any model here")).toBeTruthy();
    expect(within(cards).queryByText("GPT-6 Luna")).toBeNull();
    // No key reaches it, so it says so where it would offer to add it.
    fireEvent.click(within(cards).getAllByRole("button", { name: "Needs a key" })[0]!);
    expect(await screen.findByRole("heading", { name: "Gemini 3.1 Pro" })).toBeTruthy();
    expect(screen.getByText(/None of your keys reach Gemini 3.1 Pro. A Google, OpenRouter or Vercel AI Gateway key would/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "← All models" }));

    fireEvent.click(await screen.findByRole("checkbox", { name: "Only ones I don't have" }));
    const ranked = () => screen.getAllByRole("listitem").map((one) => one.querySelector(".mg-name b")?.textContent).filter(Boolean);
    // Hiding yours doesn't move the others up: the rank is among all.
    expect(ranked()).toEqual(["Gemini 3.1 Pro", "Plain"]);
    expect(screen.getAllByText("3").length).toBe(1);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing like it" } });
    expect(screen.getByText("No model here matches “nothing like it”.")).toBeTruthy();
    // No model has this score, which isn't the same as having them all.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Type of work" }), { target: { value: "coding" } });
    expect(screen.getByText("No model here has a score for Coding yet.")).toBeTruthy();
  });

  it("puts a teammate back on the team's model with Undo, without pinning that model", async () => {
    vi.stubEnv("OPENAI_API_KEY", "made-up");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "made-up");
    const { app } = await openGallery(() => Response.json(LIST), ["openai/gpt-6-luna", "google/gemini-3.1-pro"]);
    const chosen = async () => ((await app.client().view(viewRef("workforce-roster", "roster"), {} as never)).value as { settings: { model?: unknown } }[]).flatMap((one) => one.settings.model ?? []);
    const before = await chosen();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Gemini 3.1 Pro/ }, { timeout: 5_000 }))[0]!);
    fireEvent.click((await screen.findAllByRole("checkbox"))[0]!);
    fireEvent.click(screen.getByRole("button", { name: /^Give it to / }));
    const undo = await screen.findByRole("button", { name: "Undo" }, { timeout: 5_000 });
    expect(await chosen()).toHaveLength(before.length + 1);
    fireEvent.click(undo);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull(), { timeout: 5_000 });
    expect(await chosen()).toEqual(before);
  });

  it("says when the list doesn't load, and tries again on request", async () => {
    let down = true;
    const { out } = await openGallery(() => (down ? new Response("", { status: 503 }) : Response.json(LIST)));
    expect((await screen.findByRole("alert", {}, { timeout: 5_000 })).textContent).toContain("The list of models didn't load.");
    down = false;
    const before = out.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Worth trying" }, { timeout: 5_000 })).toBeTruthy();
    await waitFor(() => expect(out.mock.calls.length).toBe(before + 3));
  });

  it("shows the free models apart, the working one first, and opens each under its own name", async () => {
    for (const name of Object.keys(process.env)) if (/_API_KEY$/.test(name)) vi.stubEnv(name, "");
    vi.stubEnv("OPENROUTER_API_KEY", "made-up");
    const list = { data: [...LIST.data, model("x/plain:free", "X: Plain (free)", 20, "0"), model("x/broken:free", "X: Broken (free)", 50, "0")] };
    await openGallery((url) =>
      url.endsWith("/endpoints") ? Response.json({ data: { endpoints: [{ tag: "x", uptime_last_30m: url.includes("broken") ? 27 : 100 }] } })
      : url.endsWith("/zdr") ? Response.json({ data: [{ model_id: "x/plain:free", tag: "x" }] })
      : Response.json(list));
    // Ranked once: the paid one says there is a free version.
    expect(await screen.findByText("Free version", {}, { timeout: 5_000 })).toBeTruthy();
    expect(screen.queryByText("Plain (free)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Free (2)" }));
    const shown = screen.getAllByRole("listitem").filter((one) => one.className === "mg-row").map((one) => one.textContent);
    expect(shown[0]).toMatch(/Plain \(free\).*Keeps nothing you send.*Up 100%/);
    expect(shown[1]).toMatch(/Broken \(free\).*May keep what you send.*Up only 27%/);
    expect(screen.getByText(/20 free requests a minute/)).toBeTruthy();
    // Opens the free one, not the paid one of the same name, and leads to the other.
    fireEvent.click(screen.getByRole("button", { name: /^Plain \(free\)/ }));
    expect(await screen.findByRole("heading", { name: "Plain (free)" })).toBeTruthy();
    expect(screen.getByText("Its provider keeps nothing")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "$4.00 / $4.00 for 1M tokens" }));
    expect(await screen.findByRole("heading", { name: "Plain" })).toBeTruthy();
  });
});
