/**
 * A plugin pack the desktop app hands the page (opened or dropped on the app, through the one
 * receive-only bridge): the page sends its bytes to the app kit's upload route, which stages it,
 * previews it only to say early why it can't be applied, and opens the Plugins screen's preview,
 * where its one Approve is (ER-8). The page never applies; a refusal is shown, never retried. The
 * start secret those requests need is added by the desktop's main process, never read here.
 */
import { APP_PLUGIN_UPLOAD_PATH, type PreviewAnswer } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";

/** The Plugins screen's preview of what is staged: it previews it itself and puts it behind its one Approve. */
export const PLUGINS_PREVIEW_ADDRESS = "/?screen=settings&plugins=preview";

/** Where a staged pack goes next, or why it stops. */
export type StagedPack = { readonly kind: "preview"; readonly address: string } | { readonly kind: "refused"; readonly reason: string };

/** What staging a pack uses: the page's connection, and the guarded `previewPlugin` action. */
export interface StageIo {
  readonly basePath?: string;
  readonly fetcher: (input: string, init?: RequestInit) => Promise<Response>;
  readonly preview: () => Promise<PreviewAnswer>;
}

/** Send pack `name`'s `bytes` to the upload route, then preview what was staged. Never throws. */
export async function stageOpenedPack(io: StageIo, name: string, bytes: Uint8Array): Promise<StagedPack> {
  let response: Response;
  try {
    response = await io.fetcher(`${(io.basePath ?? "").replace(/\/+$/, "")}${APP_PLUGIN_UPLOAD_PATH}?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bytes as BodyInit,
    });
  } catch (error) {
    return { kind: "refused", reason: `Teammates couldn't send ${name}: ${errorText(error)}` };
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as { message?: unknown } | undefined;
    return { kind: "refused", reason: typeof body?.message === "string" ? body.message : `${name} wasn't taken (${response.status}).` };
  }
  let preview: PreviewAnswer;
  try {
    preview = await io.preview();
  } catch (error) {
    return { kind: "refused", reason: errorText(error) };
  }
  return preview.ok ? { kind: "preview", address: PLUGINS_PREVIEW_ADDRESS } : { kind: "refused", reason: preview.reason };
}
