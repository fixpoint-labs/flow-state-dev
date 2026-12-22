// @vitest-environment happy-dom
// FIX-3180: a plugin's page is drawn from its package.json → flowState.config alone, and what it saves is what was
// saved plus what was typed: a nested field typed in lands nested, and a key the page doesn't draw is
// sent back as it was, never dropped. The admin flow's reads and saves are stood in here; the real
// flow is admin.test.ts's, and a real browser's is the goal check's.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LastFailureAnswer, ListedPlugin } from "../src/admin/contract";

let plugins: ListedPlugin[] = [];
let status = { changed: false, lastFailure: null as LastFailureAnswer | null };
let needsInit = false;
const sent: unknown[] = [];
vi.mock("@flow-state-dev/react", async (original) => {
  const actual = await original<typeof import("@flow-state-dev/react")>();
  return {
    ...actual,
    useAction: () => ({ execute: async (input: unknown) => (sent.push(input), { status: "completed", output: { ok: true, needsInit } }) }),
  };
});

const { PluginSettingsPage, SettingsStatus } = await import("../src/react/index");

const config = {
  type: "object",
  properties: {
    greeting: { type: "string" },
    limits: { type: "object", properties: { perHour: { type: "number" } } },
    tags: { type: "array", items: { type: "string" } },
    setup: { type: "string", "x-fsd-trustedOnly": true },
    either: { anyOf: [{ type: "string" }, { type: "number" }] },
  },
};

const ready = (value: unknown): ListedPlugin => ({ name: "team", scope: "folder", key: "plugins.team", state: "ready", problem: null, config, value });

beforeEach(() => {
  sent.length = 0;
  needsInit = false;
  status = { changed: false, lastFailure: null };
});
afterEach(cleanup);

describe("PluginSettingsPage", () => {
  it("saves a typed nested value nested, lines as a list, and keeps what it doesn't draw", async () => {
    plugins = [ready({ greeting: "hi", either: 7, limits: { perHour: 1, keep: "me" }, unknown: { a: 1 } })];
    const { container } = render(createElement(PluginSettingsPage, { listed: plugins[0]! }));
    const input = (field: string) => container.querySelector(`[data-field="${field}"] input, [data-field="${field}"] textarea`) as HTMLInputElement;
    fireEvent.change(input("plugins.team.limits.perHour"), { target: { value: "12" } });
    fireEvent.change(input("plugins.team.tags"), { target: { value: "a\n\n b \n" } });
    fireEvent.change(input("plugins.team.greeting"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Save"));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      plugin: "team",
      scope: "folder",
      value: { either: 7, limits: { perHour: 12, keep: "me" }, tags: ["a", "b"], unknown: { a: 1 } },
    });
  });

  it("shows a field it can't draw read-only, with its settings.json key, and a trustedOnly field's note", () => {
    plugins = [ready({ either: 7 })];
    const { container } = render(createElement(PluginSettingsPage, { listed: plugins[0]! }));
    expect(container.querySelector('[data-field="plugins.team.either"]')!.textContent).toContain('Edit "plugins.team.either" in settings.json by hand.');
    expect(container.querySelector('[data-field="plugins.team.setup"] [data-trusted-only]')!.textContent).toBe("Runs on this machine.");
  });

  it("lists a plugin in a folder nobody trusted as untrusted, with no fields", () => {
    plugins = [{ name: "team", scope: "folder", key: "plugins.team", state: "untrusted", problem: "not trusted", config: null, value: null }];
    const { container } = render(createElement(PluginSettingsPage, { listed: plugins[0]! }));
    expect(container.textContent).toContain("Untrusted");
    expect(container.querySelector("[data-field]")).toBeNull();
    expect(container.querySelector("form")).toBeNull();
  });

  it("says a saved field that runs on this machine needs init before it applies", async () => {
    plugins = [ready({})];
    needsInit = true;
    const { container } = render(createElement(PluginSettingsPage, { listed: plugins[0]! }));
    fireEvent.change(container.querySelector('[data-field="plugins.team.setup"] input')!, { target: { value: "make" } });
    fireEvent.click(screen.getByText("Save"));
    await vi.waitFor(() => expect(container.querySelector("[data-needs-init]")?.textContent).toContain("`init`"));
  });
});

describe("SettingsStatus", () => {
  it("says a change waits for a restart, and shows the last failed start", () => {
    status = { changed: true, lastFailure: { message: "settings.json doesn't read", at: "2026-12-11T10:00:00.000Z" } };
    const { container } = render(createElement(SettingsStatus, status));
    expect(container.querySelector("[data-changed]")!.textContent).toContain("Restart to apply");
    expect(container.querySelector("[data-last-failure]")!.textContent).toContain("settings.json doesn't read");
  });

  it("names each setting a failed restart put back, when it was saved and where the failed version is kept, never a value, and each plugin it left off (D3)", () => {
    status = {
      changed: false,
      lastFailure: {
        message: "the start hook rejects this title",
        at: "2026-12-12T10:00:00.000Z",
        rolledBack: [
          { scope: "folder", file: "/w/.flow-state/settings.json", settings: ["note-app.title"], savedAt: "2026-12-12T09:00:00.000Z", failedCopy: "/w/.flow-state/data/note-app/failed-settings.json" },
          { scope: "user", file: "/h/.flow-state/settings.json", settings: null, savedAt: "2026-12-12T08:00:00.000Z", failedCopy: null },
        ],
        plugins: [
          { scope: "folder", name: "broken", outcome: "off" },
          { scope: "folder", name: "updated", outcome: "replaced" },
          { scope: "user", name: "gone", outcome: "removed" },
        ],
        retry: { message: "port taken", at: "2026-12-12T10:00:01.000Z" },
      },
    };
    const { container } = render(createElement(SettingsStatus, status));
    const folder = container.querySelector('[data-rolled-back="folder"]')!.textContent!;
    expect(folder).toContain("note-app.title");
    expect(folder).toContain("2026-12-12T09:00:00.000Z");
    expect(folder).toContain("/w/.flow-state/data/note-app/failed-settings.json");
    expect(container.querySelector('[data-rolled-back="user"]')!.textContent).toContain("the whole file");
    expect([...container.querySelectorAll("[data-plugin-put-back]")].map((line) => line.textContent)).toEqual([
      "Turned off plugin broken (folder): it was enabled since the last good start.",
      "Left plugin updated (folder) off: its files changed since the last good start.",
      "Plugin gone (user) was removed, not restored: its files are gone.",
    ]);
    expect(container.querySelector("[data-retry-failed]")!.textContent).toBe("Starting once more failed too, at 2026-12-12T10:00:01.000Z: port taken");
  });

  it("offers Restart now only with the app's restart, calls it, and shows why it failed", async () => {
    status = { changed: true, lastFailure: null };
    const { container, unmount } = render(createElement(SettingsStatus, status));
    expect(container.querySelector("[data-changed] button")).toBeNull();
    unmount();
    const onRestart = vi.fn(async () => {
      throw new Error("the server didn't come back");
    });
    render(createElement(SettingsStatus, { ...status, onRestart }));
    fireEvent.click(screen.getByText("Restart now"));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("the server didn't come back"));
    expect(onRestart).toHaveBeenCalledOnce();
  });

  it("shows nothing when nothing waits and no start failed", () => {
    const { container } = render(createElement(SettingsStatus, status));
    expect(container.querySelector("[data-changed], [data-last-failure]")).toBeNull();
  });
});
