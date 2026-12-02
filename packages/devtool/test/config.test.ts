import { describe, it, expect, afterEach } from "vitest";
import {
  readUserId,
  writeUserId,
  readBearerToken,
  readBasePath,
  hasInjectedUserId,
  readSessionHint,
  writeSessionHint,
  readLegacySingletonSessionHint,
  clearLegacySingletonSessionHint,
  readLastAction,
  writeLastAction,
  readDebugMode,
  traceHref,
  takeLinkedCredential,
  keptCredential,
} from "../src/react/config";

type WindowWithConfig = Window & {
  __FSD_DEVTOOL_CONFIG__?: { userId?: string; bearerToken?: string };
};
function setInjected(config: { userId?: string; bearerToken?: string } | undefined) {
  if (config === undefined) delete (window as WindowWithConfig).__FSD_DEVTOOL_CONFIG__;
  else (window as WindowWithConfig).__FSD_DEVTOOL_CONFIG__ = config;
}

describe("config — localStorage helpers", () => {
  describe("userId", () => {
    it("returns default when nothing stored", () => {
      expect(readUserId()).toBe("devuser");
    });

    it("returns stored value after write", () => {
      writeUserId("alice");
      expect(readUserId()).toBe("alice");
    });

    it("trims whitespace", () => {
      writeUserId("  bob  ");
      expect(readUserId()).toBe("bob");
    });

    it("falls back to default for blank string", () => {
      localStorage.setItem("fsd.devtool.userId", "   ");
      expect(readUserId()).toBe("devuser");
    });
  });

  describe("session hint", () => {
    const east = { baseUrl: undefined, userId: "u1", flowId: "review-east" };
    const west = { baseUrl: undefined, userId: "u1", flowId: "review-west" };

    it("returns null when nothing stored", () => {
      expect(readSessionHint(east)).toBeNull();
    });

    it("clears when set to null", () => {
      writeSessionHint(east, "sess-1");
      writeSessionHint(east, null);
      expect(readSessionHint(east)).toBeNull();
    });

    // The defect the scope exists to prevent: two copies of one kind must not
    // share a saved session, or opening the second offers the first's work.
    it("keeps two same-kind instances' hints apart", () => {
      writeSessionHint(east, "sess-east");
      writeSessionHint(west, "sess-west");

      expect(readSessionHint(east)).toBe("sess-east");
      expect(readSessionHint(west)).toBe("sess-west");
    });

    // A hint saved against one backend addresses sessions that do not exist on
    // another, and one operator's session is not another's to be offered.
    it("does not offer a hint across backends or operators", () => {
      writeSessionHint(east, "sess-east");

      expect(readSessionHint({ ...east, baseUrl: "https://other.example" })).toBeNull();
      expect(readSessionHint({ ...east, userId: "u2" })).toBeNull();
    });

    // Ids are opaque, so the key must not be forgeable by choosing one that
    // contains the separator.
    it("does not let a crafted id collide with another scope", () => {
      writeSessionHint({ baseUrl: undefined, userId: "u1", flowId: "a" }, "sess-a");
      expect(readSessionHint({ baseUrl: undefined, userId: "u1|a", flowId: "" })).toBeNull();
    });

    it("reads and clears a legacy kind-keyed hint", () => {
      localStorage.setItem("fsd.devtool.activeSession.reports", "sess-legacy");
      expect(readLegacySingletonSessionHint("reports")).toBe("sess-legacy");

      clearLegacySingletonSessionHint("reports");
      expect(readLegacySingletonSessionHint("reports")).toBeNull();
    });
  });

  describe("lastAction", () => {
    it("returns null when nothing stored", () => {
      expect(readLastAction("chat")).toBeNull();
    });

    it("reads back what was written", () => {
      writeLastAction("chat", "sendMessage");
      expect(readLastAction("chat")).toBe("sendMessage");
    });
  });

  describe("injected config (window.__FSD_DEVTOOL_CONFIG__)", () => {
    afterEach(() => setInjected(undefined));

    it("an injected userId wins over localStorage on boot", () => {
      writeUserId("alice");
      setInjected({ userId: "owner" });
      expect(readUserId()).toBe("owner");
    });

    it("falls back to localStorage/default when no userId is injected", () => {
      setInjected({ bearerToken: "t" });
      expect(readUserId()).toBe("devuser");
      writeUserId("alice");
      expect(readUserId()).toBe("alice");
    });

    it("readBearerToken returns the injected token, else undefined", () => {
      expect(readBearerToken()).toBeUndefined();
      setInjected({ bearerToken: "s3cret" });
      expect(readBearerToken()).toBe("s3cret");
    });

    it("ignores a blank injected token", () => {
      setInjected({ bearerToken: "   " });
      expect(readBearerToken()).toBeUndefined();
    });

    it("hasInjectedUserId is true only for a non-blank injected userId", () => {
      expect(hasInjectedUserId()).toBe(false);
      setInjected({ bearerToken: "t" });
      expect(hasInjectedUserId()).toBe(false);
      setInjected({ userId: "owner" });
      expect(hasInjectedUserId()).toBe(true);
      setInjected({ userId: "  " });
      expect(hasInjectedUserId()).toBe(false);
    });
  });

  // A page served on loopback is readable by any caller there; only a link from the terminal is not.
  describe("operator credential from the link", () => {
    afterEach(() => {
      setInjected(undefined);
      sessionStorage.clear();
      history.replaceState(null, "", "/");
    });

    it("reads the link's fragment first, keeps a copy for the tab, and takes it out of the address bar", () => {
      setInjected({ bearerToken: "from-the-page" });
      history.replaceState(null, "", "/tasks?x=1#fsd-token=minted");
      expect(readBearerToken()).toBe("minted");
      expect(location.hash).toBe("");
      expect(location.pathname + location.search).toBe("/tasks?x=1");
      // A reload or a link inside the tab: the tab's copy still wins over the page global.
      expect(readBearerToken()).toBe("minted");
    });

    it("falls back to the page global when the tab holds no credential", () => {
      setInjected({ bearerToken: "from-the-page" });
      expect(readBearerToken()).toBe("from-the-page");
    });

    // Behind one proxy every app shares the origin, and its switcher moves this tab between them.
    it("keeps a credential for the app whose link brought it: another app on the origin never reads it", () => {
      const mount = (href: string) => {
        document.head.querySelector("base")?.remove();
        const element = document.createElement("base");
        element.setAttribute("href", href);
        document.head.prepend(element);
      };
      try {
        mount("/teammates/");
        history.replaceState(null, "", "/teammates/#fsd-token=teammates-credential");
        expect(readBearerToken()).toBe("teammates-credential");
        mount("/shift-manager/");
        history.replaceState(null, "", "/shift-manager/");
        expect(readBearerToken()).toBeUndefined();
        mount("/teammates/");
        history.replaceState(null, "", "/teammates/");
        expect(readBearerToken()).toBe("teammates-credential");
      } finally {
        document.head.querySelector("base")?.remove();
      }
      });

    // A page fronting several apps (the super app's DevTool) keeps one copy per app, so a credential handed
    // over for one app is never sent to another.
    it("keeps a credential under the key a page names, and nowhere else", () => {
      history.replaceState(null, "", "/devtool/?app=lab#fsd-token=minted");
      expect(takeLinkedCredential("per-app.lab")).toBe("minted");
      expect(location.hash).toBe("");
      expect(keptCredential("per-app.lab")).toBe("minted");
      expect(keptCredential("per-app.other")).toBeUndefined();
      expect(readBearerToken()).toBeUndefined();
    });

    it("hands the credential to the DevTool by the link's fragment, never its query", () => {
      expect(traceHref("http://127.0.0.1:5555/", "s1")).toBe("http://127.0.0.1:5555/?session=s1");
      history.replaceState(null, "", "/#fsd-token=minted");
      readBearerToken();
      const href = new URL(traceHref("http://127.0.0.1:5555/", "s1"));
      expect(href.searchParams.get("session")).toBe("s1");
      expect(href.searchParams.has("fsd-token")).toBe(false);
      expect(href.hash).toBe("#fsd-token=minted");
    });
  });

  describe("debugMode", () => {
    it("defaults to false", () => {
      expect(readDebugMode()).toBe(false);
    });

    it('returns true when localStorage has "true"', () => {
      localStorage.setItem("fsd.devtool.debugMode", "true");
      expect(readDebugMode()).toBe(true);
    });

    it("returns false for any other value", () => {
      localStorage.setItem("fsd.devtool.debugMode", "yes");
      expect(readDebugMode()).toBe(false);
    });
  });
});

describe("readBasePath — the sub-route a proxy serves the page under", () => {
  afterEach(() => document.head.querySelector("base")?.remove());
  const base = (href: string) => {
    const element = document.createElement("base");
    element.setAttribute("href", href);
    document.head.prepend(element);
  };

  it("is empty with no <base>, so a page that ships none keeps same-origin API calls", () => {
    expect(readBasePath()).toBe("");
  });

  it("is empty for the root <base> a page ships with", () => {
    base("/");
    expect(readBasePath()).toBe("");
  });

  it("is the prefix, without its trailing slash, when a proxy rewrote the <base>", () => {
    base("/teammates/");
    expect(readBasePath()).toBe("/teammates");
  });
});
