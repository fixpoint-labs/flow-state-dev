/**
 * How the DevTool page holds an app's operator credential. What matters: the
 * credential a link handed over reaches only the app it was opened on, survives
 * a reload of this tab, and leaves the address bar; and the names it is read and
 * handed over under are the ones the app's own pages use, so a rename there
 * fails here, not as a 401 in the browser.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CREDENTIAL_FRAGMENT, TAB_CREDENTIAL_KEY, keptCredential, takeLinkedCredential } from "./operator-credential.mjs";

/** A tab at `address`: its location, its own sessionStorage, and a history that rewrites the address. */
function tab(address) {
  const url = new URL(address, "http://127.0.0.1:8080");
  const stored = new Map();
  const win = {
    location: { get hash() { return url.hash; }, get pathname() { return url.pathname; }, get search() { return url.search; } },
    sessionStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)) },
    history: { state: null, replaceState: (_s, _t, next) => { const n = new URL(next, url); url.hash = n.hash; url.search = n.search; } },
  };
  return { win, address: () => `${url.pathname}${url.search}${url.hash}`, stored };
}

describe("the operator credential on the DevTool page", () => {
  it("keeps what the link handed over for the app it opened, and takes it out of the address", () => {
    const t = tab("/devtool/?app=teammates#fsd-token=minted");
    takeLinkedCredential("teammates", t.win);
    assert.equal(keptCredential("teammates", t.win), "minted");
    assert.equal(t.address(), "/devtool/?app=teammates");
    // A reload has no `#` any more: the tab's copy still opens the app.
    takeLinkedCredential("teammates", t.win);
    assert.equal(keptCredential("teammates", t.win), "minted");
  });

  it("never sends one app's credential to another", () => {
    const t = tab("/devtool/?app=teammates#fsd-token=minted");
    takeLinkedCredential("teammates", t.win);
    assert.equal(keptCredential("kitchen-sink", t.win), undefined);
  });

  it("keeps nothing without an app to keep it for, and still clears the address", () => {
    const t = tab("/devtool/#fsd-token=minted");
    takeLinkedCredential(null, t.win);
    assert.equal(t.stored.size, 0);
    assert.equal(t.address(), "/devtool/");
  });

  it("reads and hands over under the names the app's own pages use", () => {
    const root = new URL("../../../", import.meta.url);
    const devtool = readFileSync(new URL("packages/devtool/src/react/config.ts", root), "utf8");
    assert.match(devtool, new RegExp(`TAB_CREDENTIAL_KEY = "${TAB_CREDENTIAL_KEY.replace(/\./g, "\\.")}"`));
    const core = readFileSync(new URL("packages/core/src/types/auth.ts", root), "utf8");
    assert.match(core, new RegExp(`OPERATOR_CREDENTIAL_FRAGMENT = "${CREDENTIAL_FRAGMENT}"`));
  });
});
