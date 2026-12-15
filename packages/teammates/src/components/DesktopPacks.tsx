/**
 * In the desktop app: a plugin pack the person opens or drops on it arrives over the app's one
 * receive-only bridge, and this sends it to the upload route (`stageOpenedPack`), then opens the
 * Plugins screen's preview, where it is approved or not. A refusal is shown here until dismissed.
 * Outside the desktop app there is no bridge, and this draws nothing.
 */
// FIX-3156 slice 2.
import { useEffect, useState } from "react";
import { APP_ADMIN_GUARDED_FLOW, APP_DESKTOP_BRIDGE, APP_PLUGIN_PREVIEW, type DesktopBridge, type PreviewAnswer } from "@flow-state-dev/app/react";
import { useAppClient } from "../app";
import { oneAtATime, stageOpenedPack } from "../lib/desktop-packs";
import { useAdminAction } from "./AppScreen";

export function DesktopPacks() {
  const { connection } = useAppClient();
  const preview = useAdminAction<PreviewAnswer>(APP_PLUGIN_PREVIEW, APP_ADMIN_GUARDED_FLOW);
  const [refusal, setRefusal] = useState<string>();

  useEffect(() => {
    const bridge = (window as unknown as Record<string, DesktopBridge | undefined>)[APP_DESKTOP_BRIDGE];
    if (bridge === undefined) return;
    const fetcher = connection.fetcher ?? ((input: string, init?: RequestInit) => fetch(input, init));
    // One pack at a time: the server stages one, so a pack that arrives while another is on its way is dropped.
    const stage = oneAtATime((name, bytes) => stageOpenedPack({ basePath: connection.basePath, fetcher, preview: () => preview({}), href: window.location.href }, name, bytes));
    return bridge.onPack((name, bytes) => {
      setRefusal(undefined);
      void stage(name, bytes).then((staged) => {
        if (staged.kind === "preview") window.location.assign(staged.address);
        else setRefusal(`${name}: ${staged.reason}`);
      });
    });
  }, [connection, preview]);

  if (refusal === undefined) return null;
  return (
    <div role="alert" aria-label="Plugin not installed" className="fixed right-4 bottom-4 z-50 max-w-md rounded-md border bg-background p-3 text-sm shadow-lg">
      <p className="whitespace-pre-wrap text-destructive">{refusal}</p>
      <button type="button" className="mt-2 text-xs underline" onClick={() => setRefusal(undefined)}>
        Dismiss
      </button>
    </div>
  );
}
