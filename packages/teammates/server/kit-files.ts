/**
 * The kit files the server answers beside the flows, as a transport adapter for
 * `createFlowState({ adapters })`: each kit's built screens (`KIT_SCREENS_PATH<kit>.js` and `.css`),
 * and each kit in `kits/` packed to download (`KIT_DOWNLOADS_PATH<kit>.teammates-kit`), which the
 * Kits screen's *Export* links to. Neither dispatches a request.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { InboundTransportAdapter } from "@flow-state-dev/engine/host";
import { KIT_DOWNLOADS_PATH } from "./admin-ref.ts";
import { KIT_EXTENSION, kitNameSchema } from "./kits/manifest.ts";
import { KIT_SCREENS_PATH, type KitScreens } from "./kits/screens.ts";
import { packKit } from "./kits/share.ts";

/** Serve `screens`, and the kits in `appDir`'s `kits/` packed to download. */
export function kitFilesAdapter(appDir: string, screens: KitScreens): InboundTransportAdapter {
  return {
    source: "teammates-kit-files",
    createBindings: () => ({
      routes: [
        {
          method: "GET",
          path: `${KIT_SCREENS_PATH}:file`,
          handler: async (_req, { params }) => {
            const file = screens.file(params.file!);
            if (file === undefined) return text(404, "No such kit screens.");
            return new Response(await readFile(file.path), { headers: { "content-type": file.type, "cache-control": "public, max-age=31536000, immutable" } });
          },
        },
        {
          method: "GET",
          path: `${KIT_DOWNLOADS_PATH}:file`,
          handler: async (_req, { params }) => {
            const name = params.file!.endsWith(KIT_EXTENSION) ? params.file!.slice(0, -KIT_EXTENSION.length) : "";
            if (!kitNameSchema.safeParse(name).success) return text(404, "No such kit.");
            const dir = mkdtempSync(join(tmpdir(), "teammates-export-"));
            try {
              const packed = await packKit(appDir, name, dir).catch((error: Error) => error);
              if (packed instanceof Error) return text(422, packed.message);
              return new Response(await readFile(packed.file), {
                headers: { "content-type": "application/gzip", "content-disposition": `attachment; filename="${basename(packed.file)}"`, "cache-control": "no-store" },
              });
            } finally {
              rmSync(dir, { recursive: true, force: true });
            }
          },
        },
      ],
    }),
  };
}

const text = (status: number, body: string) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
