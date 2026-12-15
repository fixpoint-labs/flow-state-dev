// FIX-3156 slice 3b: the menu's Restart is the app's own restart (the admin flow's guarded `restart`,
// with the start secret, so FIX-3191's rollback applies), and its Plugins opens the Plugins screen
// (FIX-3227's), keeping the page's own place.
import { describe, expect, it } from "vitest";
import { APP_ADMIN_GUARDED_FLOW, APP_ADMIN_RESTART, APP_START_SECRET_HEADER } from "@flow-state-dev/app/react";
import { pluginsAddress, restartRequest } from "../src/menu";

describe("the menu's Plugins", () => {
  it("opens Settings at its Plugins section, on the page's own origin and place", () => {
    expect(pluginsAddress("http://127.0.0.1:4100/?worker=teammates.chief-of-staff")).toBe("http://127.0.0.1:4100/?worker=teammates.chief-of-staff&screen=settings&plugins=open");
  });
});

describe("the menu's Restart", () => {
  it("is the admin flow's guarded restart, with the start secret, to the reported origin", () => {
    const { url, init } = restartRequest("http://127.0.0.1:4100", "s3cret");
    expect(url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:4100/api/flows/${APP_ADMIN_GUARDED_FLOW}/[^/]+/actions/${APP_ADMIN_RESTART}$`));
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)[APP_START_SECRET_HEADER]).toBe("s3cret");
    const body = JSON.parse(String(init.body)) as { input: unknown; sessionId: string };
    expect(body.input).toEqual({});
    expect(url).toContain(`/${body.sessionId}/`);
  });
});
