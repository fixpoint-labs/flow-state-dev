/**
 * What two of the menu's items ask the reported page. *Plugins* opens FIX-3227's Plugins screen:
 * Settings, at its Plugins section, keeping the page's own place. *Restart* is the app's own
 * restart, the admin flow's guarded `restart` (the serving child exits 75 and the restart parent
 * starts a new one), so FIX-3191's rollback applies to it as to Settings' Restart. It carries the
 * start secret, which only the main process holds.
 */
// FIX-3156 slice 3b.
import { APP_ADMIN_GUARDED_FLOW, APP_ADMIN_RESTART, APP_START_SECRET_HEADER } from "@flow-state-dev/app/react";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";

/** The address that opens Settings at its Plugins section, from the page's own `href`. */
export function pluginsAddress(href: string): string {
  const url = new URL(href);
  url.searchParams.set("screen", "settings");
  url.searchParams.set("plugins", "open");
  return url.href;
}

/** The request that asks the server at `origin` to restart, with the start secret. A run of its own, in no conversation. */
export function restartRequest(origin: string, secret: string): { url: string; init: RequestInit } {
  const sessionId = oneOffSessionId();
  return {
    url: `${origin}/api/flows/${APP_ADMIN_GUARDED_FLOW}/${sessionId}/actions/${APP_ADMIN_RESTART}`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json", [APP_START_SECRET_HEADER]: secret },
      body: JSON.stringify({ input: {}, userId: "desktop", sessionId }),
    },
  };
}
