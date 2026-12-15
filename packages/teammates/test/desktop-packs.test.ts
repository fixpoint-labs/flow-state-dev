// FIX-3156 slice 2: a pack the desktop app hands the page is sent to the upload route, previewed only
// to say early why a pack can't be applied, and then the page opens the Plugins screen's preview,
// where its one Approve is. The page never applies, and a refusal is shown, never retried.
import { describe, expect, it, vi } from "vitest";
import { APP_PLUGIN_UPLOAD_PATH, type PreviewAnswer } from "@flow-state-dev/app/react";
import { PLUGINS_PREVIEW_ADDRESS, stageOpenedPack } from "../src/lib/desktop-packs";

const bytes = new Uint8Array([31, 139, 8]);
const okPreview: PreviewAnswer = { ok: true, name: "standup", version: "0.1.0", files: ["plugin.json"], hash: "h", source: "standup-0.1.0.fsd-plugin.tgz", replaces: {} };

function io(upload: Response | Error, preview: PreviewAnswer | Error = okPreview) {
  const fetcher = vi.fn(async (_input: string, _init?: RequestInit) => {
    if (upload instanceof Error) throw upload;
    return upload;
  });
  const previewPlugin = vi.fn(async () => {
    if (preview instanceof Error) throw preview;
    return preview;
  });
  return { fetcher, preview: previewPlugin, basePath: "/lab/" };
}

describe("a pack the desktop hands the page", () => {
  it("is sent as bytes to the upload route under its file name, then opens the Plugins screen's preview", async () => {
    const calls = io(Response.json({ ok: true, source: "standup-0.1.0.fsd-plugin.tgz" }));
    expect(await stageOpenedPack(calls, "standup 0.1.0.fsd-plugin.tgz", bytes)).toEqual({ kind: "preview", address: PLUGINS_PREVIEW_ADDRESS });
    expect(calls.fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = calls.fetcher.mock.calls[0]!;
    expect(url).toBe(`/lab${APP_PLUGIN_UPLOAD_PATH}?name=standup%200.1.0.fsd-plugin.tgz`);
    expect(init).toMatchObject({ method: "POST", body: bytes, headers: { "content-type": "application/octet-stream" } });
    expect(calls.preview).toHaveBeenCalledTimes(1);
    expect(PLUGINS_PREVIEW_ADDRESS).toBe("/?screen=settings&plugins=preview");
  });

  for (const [status, message] of [
    [413, "A plugin pack is at most 20 MB; this one is larger."],
    [400, "That isn't a plugin pack."],
    [401, "The start secret is missing or wrong."],
    [403, "A plugin can't be sent from another site."],
  ] as const) {
    it(`shows the server's reason on ${status}, sends once, and previews nothing`, async () => {
      const calls = io(Response.json({ error: "refused", message }, { status }));
      expect(await stageOpenedPack(calls, "x.fsd-plugin.tgz", bytes)).toEqual({ kind: "refused", reason: message });
      expect(calls.fetcher).toHaveBeenCalledTimes(1);
      expect(calls.preview).not.toHaveBeenCalled();
    });
  }

  it("shows why a staged pack can't be applied, and opens nothing", async () => {
    const calls = io(Response.json({ ok: true, source: "x" }), { ok: false, reason: "plugin.json names another FSD" });
    expect(await stageOpenedPack(calls, "x.fsd-plugin.tgz", bytes)).toEqual({ kind: "refused", reason: "plugin.json names another FSD" });
  });

  it("says the pack wasn't sent when the request itself fails, and an answer with no reason by its status", async () => {
    expect(await stageOpenedPack(io(new Error("offline")), "x.fsd-plugin.tgz", bytes)).toEqual({ kind: "refused", reason: "Teammates couldn't send x.fsd-plugin.tgz: offline" });
    expect(await stageOpenedPack(io(new Response("", { status: 500 })), "x.fsd-plugin.tgz", bytes)).toEqual({ kind: "refused", reason: "x.fsd-plugin.tgz wasn't taken (500)." });
  });
});
