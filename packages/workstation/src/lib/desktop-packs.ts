/**
 * A plugin pack the desktop app hands the page (opened or dropped on the app, through the one
 * receive-only bridge): the page sends its bytes to the app kit's upload route, which stages it,
 * previews it only to say early why it can't be applied, and opens the Plugins screen's preview
 * (`pluginPreviewAddress`, the page's own place kept),
 * where its one Approve is (ER-8). The page never applies; a refusal is shown, never retried. The
 * start secret those requests need is added by the desktop's main process, never read here.
 */
import { APP_PLUGIN_UPLOAD_PATH, type PreviewAnswer } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { pluginPreviewAddress } from "./address";

/**
 * Send pack `name`'s `bytes` to the upload route over the page's connection (`basePath`, `fetcher`),
 * then preview what was staged with the guarded `previewPlugin` action. Answers where the page goes
 * next (`preview`, with the address) or why it stops (`refused`, with the reason). Never throws.
 */
export async function stageOpenedPack(
  io: {
    readonly basePath?: string;
    readonly fetcher: (input: string, init?: RequestInit) => Promise<Response>;
    readonly preview: () => Promise<PreviewAnswer>;
    /** The page's address now: the preview's address keeps its parameters. */
    readonly href: string;
  },
  name: string,
  bytes: Uint8Array,
) {
  let response: Response;
  try {
    response = await io.fetcher(`${(io.basePath ?? "").replace(/\/+$/, "")}${APP_PLUGIN_UPLOAD_PATH}?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bytes as BodyInit,
    });
  } catch (error) {
    return refused(`Workstation couldn't send ${name}: ${errorText(error)}`);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as { message?: unknown } | undefined;
    return refused(typeof body?.message === "string" ? body.message : `${name} wasn't taken (${response.status}).`);
  }
  let preview: PreviewAnswer;
  try {
    preview = await io.preview();
  } catch (error) {
    return refused(errorText(error));
  }
  return preview.ok ? { kind: "preview" as const, address: pluginPreviewAddress(io.href) } : refused(preview.reason);
}

/** What the person is told about a pack that arrived while another was still being sent. */
export const ONE_PACK_AT_A_TIME = "Open one plugin at a time.";

/**
 * Wrap `stage` so one pack goes at a time: the server has one stage slot, so a pack sent while
 * another is still being sent and previewed would replace it. A pack that arrives meanwhile (several
 * dropped or opened at once, or one more on top) is dropped and answers {@link ONE_PACK_AT_A_TIME};
 * nothing waits in a queue.
 */
export function oneAtATime<T>(stage: (name: string, bytes: Uint8Array) => Promise<T>) {
  let busy = false;
  return async (name: string, bytes: Uint8Array) => {
    if (busy) return refused(ONE_PACK_AT_A_TIME);
    busy = true;
    try {
      return await stage(name, bytes);
    } finally {
      busy = false;
    }
  };
}

/** A staged pack that stops here, and why. */
const refused = (reason: string) => ({ kind: "refused" as const, reason });
