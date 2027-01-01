/**
 * In the desktop app: a plugin pack the person opens or drops on it arrives over the app's one
 * receive-only bridge. This stages and previews it with the Plugins screen's own steps
 * (`usePluginChanges`), then opens that screen's preview, where it is approved or not. It never
 * applies. A refusal is shown here until dismissed, never retried.
 * Outside the desktop app there is no bridge, and this draws nothing.
 */
// FIX-3156 slice 2.
import { useEffect, useRef, useState } from "react";
import { APP_DESKTOP_BRIDGE, usePluginChanges, type DesktopBridge } from "@flow-state-dev/app/react";
import { errorText } from "@flow-state-dev/core/helpers";
import { pluginPreviewAddress } from "../lib/address";

export function DesktopPacks() {
  const changes = usePluginChanges();
  const steps = useRef(changes);
  steps.current = changes;
  const [refusal, setRefusal] = useState<string>();

  useEffect(() => {
    const bridge = (window as unknown as Record<string, DesktopBridge | undefined>)[APP_DESKTOP_BRIDGE];
    if (bridge === undefined) return;
    let sending = false;
    return bridge.onPack((name, bytes) => {
      // The server stages one pack at a time: another sent now would replace the first under its preview, so it is dropped.
      if (sending) return setRefusal(`${name}: Open one plugin at a time.`);
      sending = true;
      setRefusal(undefined);
      void steps.current
        .stagedInstall(new File([bytes as BlobPart], name))
        // The page's own place is kept: the preview's address keeps its parameters.
        .then(() => window.location.assign(pluginPreviewAddress(window.location.href)))
        .catch((error: unknown) => setRefusal(`${name}: ${errorText(error)}`))
        .finally(() => (sending = false));
    });
  }, []);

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
