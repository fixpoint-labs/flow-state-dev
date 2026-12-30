"use client";

import { DevToolPanel } from "@flow-state-dev/devtool/react";
import { BASE_PATH } from "@/lib/base-path";
import { TESTBED_USER_ID } from "@/lib/testbed-principal";

/**
 * Embedded DevTool panel for testbed. Mounted at `/devtool` so PR and
 * Vercel previews are observable from the same origin as the main app.
 *
 * `userId` is the app's one user, the same one `app/page.tsx` passes: the
 * server resolves every caller to it (`lib/testbed-principal.ts`), so both
 * surfaces see the same sessions.
 *
 * `userIdControl="host"` hides the panel's userId editor since the host owns
 * identity here. `baseUrl` is the app's base path, so the panel reaches the
 * flow API when the app is served under a sub-route.
 */
export default function DevToolPage() {
  return (
    <div data-testid="devtool-panel" className="h-full">
      <DevToolPanel baseUrl={BASE_PATH} userId={TESTBED_USER_ID} userIdControl="host" />
    </div>
  );
}
