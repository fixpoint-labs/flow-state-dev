// @vitest-environment happy-dom
// FIX-3156 slice 2: a pack the desktop app hands the page is staged and previewed with the Plugins
// screen's own steps, and then the page opens that screen's preview, where its one Approve is. The
// page never applies, and a refusal is shown, never retried.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_DESKTOP_BRIDGE, APP_PLUGIN_UPLOAD_PATH, type DesktopBridge } from "@flow-state-dev/app/react";
import { AppProvider } from "../src/app";
import { DesktopPacks } from "../src/components/DesktopPacks";
import { stubServer } from "./stub-server";

const PLACE = "http://127.0.0.1:4100/?worker=teammates.chief-of-staff";
const bytes = new Uint8Array([31, 139, 8]);
const staged = { ok: true, name: "standup", version: "0.1.0", files: ["package.json"], workingRootFiles: [], hash: "h", source: "standup-0.1.0.fsd-plugin", replaces: {}, safeMode: true };

let went: string[];
beforeEach(() => {
  went = [];
  vi.spyOn(window.location, "assign").mockImplementation((to) => void went.push(String(to)));
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(PLACE);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>)[APP_DESKTOP_BRIDGE];
});

/** The page under the desktop's bridge: `open` hands it a pack, as the app does. `upload` answers the upload route. */
function desktop(upload: () => Response | Promise<Response>, preview: unknown = staged) {
  const listeners = new Set<Parameters<DesktopBridge["onPack"]>[0]>();
  const bridge: DesktopBridge = { onPack: (listener) => (listeners.add(listener), () => void listeners.delete(listener)) };
  (window as unknown as Record<string, unknown>)[APP_DESKTOP_BRIDGE] = bridge;
  const guarded: string[] = [];
  const stand = stubServer({
    answer: ({ path }) => {
      guarded.push(path.split("/").at(-1)!);
      return preview;
    },
  });
  const uploads: { url: string; init?: RequestInit }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (!String(url).includes(APP_PLUGIN_UPLOAD_PATH)) return stand.fetcher(url, init);
    uploads.push({ url: String(url), init });
    return upload();
  }) as typeof fetch;
  render(
    <StrictMode>
      <AppProvider client={stand.client} connection={{ basePath: "/lab/", fetcher }}>
        <DesktopPacks />
      </AppProvider>
    </StrictMode>,
  );
  return { uploads, guarded, open: (name: string) => act(() => listeners.forEach((listener) => listener(name, bytes))) };
}
const taken = () => Response.json({ ok: true, source: "standup-0.1.0.fsd-plugin" });
const shown = async () => (await screen.findByRole("alert", { name: "Plugin not installed" })).querySelector("p")!.textContent;

describe("a pack the desktop hands the page", () => {
  it("is sent as bytes to the upload route under its file name, then opens the Plugins screen's preview", async () => {
    const page = desktop(taken);
    page.open("standup 0.1.0.fsd-plugin");
    // The page's own place is kept: closing Settings goes back to the teammate that was open.
    await waitFor(() => expect(went).toEqual(["/?worker=teammates.chief-of-staff&screen=plugins&plugins=preview"]));
    expect(page.uploads).toHaveLength(1);
    expect(page.uploads[0]!.url).toBe(`/lab${APP_PLUGIN_UPLOAD_PATH}?name=standup%200.1.0.fsd-plugin`);
    expect(new Uint8Array(await (page.uploads[0]!.init!.body as File).arrayBuffer())).toEqual(bytes);
    // Previewed once, and nothing applied.
    expect(page.guarded).toEqual(["previewPlugin"]);
  });

  it("shows the server's reason when it refuses the pack, sends once, and previews nothing", async () => {
    const page = desktop(() => Response.json({ error: "refused", message: "That isn't a plugin pack." }, { status: 400 }));
    page.open("x.fsd-plugin");
    expect(await shown()).toBe("x.fsd-plugin: That isn't a plugin pack.");
    expect(page.uploads).toHaveLength(1);
    expect(page.guarded).toEqual([]);
    expect(went).toEqual([]);
  });

  it("shows why a staged pack can't be applied, and opens nothing", async () => {
    desktop(taken, { ok: false, reason: "package.json names another FSD" }).open("x.fsd-plugin");
    expect(await shown()).toBe("x.fsd-plugin: package.json names another FSD");
    expect(went).toEqual([]);
  });

  it("names the pack when the request itself fails", async () => {
    desktop(() => Promise.reject(new Error("offline"))).open("x.fsd-plugin");
    expect(await shown()).toBe("x.fsd-plugin: offline");
  });
});

describe("packs that arrive together", () => {
  // The server stages one pack at a time: a second pack sent while the first is still being sent and
  // previewed would replace it under the person's preview. So the first goes on, the rest are dropped
  // with one line, and once the first is done the next pack the person opens goes on as usual.
  it("send only the first; the rest are dropped with one line, and the next one after goes on", async () => {
    let finish: (answer: Response) => void = () => {};
    const page = desktop(() => new Promise((resolve) => (finish = resolve)));
    page.open("a.fsd-plugin");
    page.open("b.fsd-plugin");
    expect(await shown()).toBe("b.fsd-plugin: Open one plugin at a time.");
    // The line b drew doesn't let a third pack through.
    page.open("c.fsd-plugin");
    expect(page.uploads.map((sent) => sent.url.split("name=")[1])).toEqual(["a.fsd-plugin"]);
    finish(Response.json({ message: "That isn't a plugin pack." }, { status: 400 }));
    await waitFor(async () => expect(await shown()).toBe("a.fsd-plugin: That isn't a plugin pack."));
    page.open("d.fsd-plugin");
    await waitFor(() => expect(page.uploads).toHaveLength(2));
    finish(taken());
    await waitFor(() => expect(went).toHaveLength(1));
  });
});
