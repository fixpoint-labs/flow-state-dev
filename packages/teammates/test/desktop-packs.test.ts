// FIX-3156 slice 2: a pack the desktop app hands the page is sent to the upload route, previewed only
// to say early why a pack can't be applied, and then the page opens the Plugins screen's preview,
// where its one Approve is. The page never applies, and a refusal is shown, never retried.
import { describe, expect, it, vi } from "vitest";
import { APP_PLUGIN_UPLOAD_PATH, type PreviewAnswer } from "@flow-state-dev/app/react";
import { ONE_PACK_AT_A_TIME, oneAtATime, stageOpenedPack } from "../src/lib/desktop-packs";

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
  return { fetcher, preview: previewPlugin, basePath: "/lab/", href: "http://127.0.0.1:4100/?worker=teammates.chief-of-staff" };
}

describe("a pack the desktop hands the page", () => {
  it("is sent as bytes to the upload route under its file name, then opens the Plugins screen's preview", async () => {
    const calls = io(Response.json({ ok: true, source: "standup-0.1.0.fsd-plugin.tgz" }));
    // The page's own place is kept: closing Settings goes back to the teammate that was open.
    expect(await stageOpenedPack(calls, "standup 0.1.0.fsd-plugin.tgz", bytes)).toEqual({ kind: "preview", address: "/?worker=teammates.chief-of-staff&screen=settings&plugins=preview" });
    expect(calls.fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = calls.fetcher.mock.calls[0]!;
    expect(url).toBe(`/lab${APP_PLUGIN_UPLOAD_PATH}?name=standup%200.1.0.fsd-plugin.tgz`);
    expect(init).toMatchObject({ method: "POST", body: bytes, headers: { "content-type": "application/octet-stream" } });
    expect(calls.preview).toHaveBeenCalledTimes(1);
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

describe("packs that arrive together", () => {
  // The server stages one pack at a time: a second pack sent while the first is still being sent and
  // previewed would replace it under the person's preview. So the first goes on, the rest are dropped
  // with one line, and once the first is done the next pack the person opens goes on as usual.
  it("send only the first; the rest are dropped with one line, and the next one after goes on", async () => {
    let finish: (value: { kind: "preview"; address: string }) => void = () => {};
    const stage = vi.fn((_name: string, _bytes: Uint8Array) => new Promise<{ kind: "preview"; address: string }>((resolve) => (finish = resolve)));
    const take = oneAtATime(stage);
    const first = take("a.fsd-plugin.tgz", bytes);
    expect(await take("b.fsd-plugin.tgz", bytes)).toEqual({ kind: "refused", reason: ONE_PACK_AT_A_TIME });
    expect(stage).toHaveBeenCalledTimes(1);
    expect(stage.mock.calls[0]![0]).toBe("a.fsd-plugin.tgz");
    finish({ kind: "preview", address: "/?screen=settings&plugins=preview" });
    expect(await first).toEqual({ kind: "preview", address: "/?screen=settings&plugins=preview" });
    const later = take("c.fsd-plugin.tgz", bytes);
    finish({ kind: "preview", address: "/x" });
    await later;
    expect(stage).toHaveBeenCalledTimes(2);
  });

  it("let the next pack through after the first is refused or fails", async () => {
    const stage = vi.fn(async () => {
      throw new Error("boom");
    });
    const take = oneAtATime(stage);
    await expect(take("a.fsd-plugin.tgz", bytes)).rejects.toThrow("boom");
    await expect(take("b.fsd-plugin.tgz", bytes)).rejects.toThrow("boom");
    expect(stage).toHaveBeenCalledTimes(2);
  });
});
