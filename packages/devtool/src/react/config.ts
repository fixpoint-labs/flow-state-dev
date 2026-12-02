/**
 * localStorage helpers for panel state that should persist across reloads:
 * userId, the session hint per flow instance, last-dispatched action per
 * instance, debug toggles. All readers are SSR-safe — they return defaults when
 * `window` is undefined so the panel can render during a Next.js prerender pass.
 *
 * ## Why a session hint is scoped, and why it stays a hint
 *
 * A saved session is a convenience, never permission to guess which copy of a
 * flow the operator meant. Two instances of one kind have different ids and
 * different sessions, so the key carries the CONNECTION, the USER and the EXACT
 * INSTANCE ID — a session saved under `engineer-a` must not be offered under
 * `engineer-b`, nor under the same id on a different backend or for a different
 * operator. The bearer token is deliberately NOT part of the key: it is a
 * credential, and credentials are never written to localStorage.
 *
 * Reading one is still not installing it. The provider revalidates the hint
 * against an admitted session read before anything renders under it — see
 * `context/devtool-context.tsx`.
 */
import { DEFAULT_LOCAL_USER_ID, OPERATOR_CREDENTIAL_FRAGMENT } from "@flow-state-dev/core/types";

const USER_ID_KEY = "fsd.devtool.userId";
/** The local user `fsdev run` and `fsdev chat` default to as well. */
const DEFAULT_USER_ID = DEFAULT_LOCAL_USER_ID;
const ACTIVE_SESSION_PREFIX = "fsd.devtool.activeSession.";
const LAST_ACTION_PREFIX = "fsd.devtool.lastAction.";
const TRACE_ITEMS_VISIBLE_KEY = "fsd.devtool.traceItemsVisible";

const hasWindow = (): boolean => typeof window !== "undefined";

/**
 * Connection config `fsdev dev` injects into the page (`window.__FSD_DEVTOOL_CONFIG__`)
 * from the app's `fsdev.config.ts` `devtool` block. Present only under the
 * standalone `fsdev dev` shell; absent for embedded hosts and SSR.
 */
type InjectedConfig = { userId?: string; bearerToken?: string };

function readInjectedConfig(): InjectedConfig {
  if (!hasWindow()) return {};
  const injected = (window as unknown as { __FSD_DEVTOOL_CONFIG__?: unknown })
    .__FSD_DEVTOOL_CONFIG__;
  return injected !== null && typeof injected === "object"
    ? (injected as InjectedConfig)
    : {};
}

function injectedUserId(): string | undefined {
  const injected = readInjectedConfig().userId;
  return typeof injected === "string" && injected.trim() ? injected : undefined;
}

/** True when `fsdev dev` injected a non-blank `userId` into the page global. */
export function hasInjectedUserId(): boolean {
  return injectedUserId() !== undefined;
}

export function readUserId(): string {
  // The app-declared userId wins on boot (it's the identity a secured flow
  // expects); otherwise fall back to the operator's persisted choice.
  const injected = injectedUserId();
  if (injected) return injected;
  if (!hasWindow()) return DEFAULT_USER_ID;
  const stored = window.localStorage.getItem(USER_ID_KEY);
  return stored?.trim() ? stored : DEFAULT_USER_ID;
}

/** Where the tab keeps the operator credential a link brought: this tab, this origin, never `localStorage`. */
export const TAB_CREDENTIAL_KEY = "fsd.devtool.operatorCredential";

/**
 * The tab's key for the app this page is: one per {@link readBasePath}, so
 * behind a proxy that serves several apps on one origin (and moves a tab
 * between them), one app's credential is never sent to another's server.
 * The key is `TAB_CREDENTIAL_KEY:<base path>`.
 */
function tabCredentialKey(): string {
  return `${TAB_CREDENTIAL_KEY}:${readBasePath()}`;
}

/**
 * The operator credential this tab holds: from the address's `#fsd-token=…`
 * when the page was opened from a link carrying one (the link `fsdev dev`
 * printed, a trace link), else the copy the tab kept under `storageKey`
 * (by default this app's key, `TAB_CREDENTIAL_KEY:<base path>`).
 * Reading the link keeps a copy under `storageKey` and takes the credential
 * out of the address bar. `undefined` with neither.
 *
 * @param storageKey Where this tab keeps it. A page fronting several apps
 *   passes one key per app, so one app's credential is never sent to another.
 */
export function takeLinkedCredential(storageKey: string = tabCredentialKey()): string | undefined {
  if (!hasWindow()) return undefined;
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const linked = fragment.get(OPERATOR_CREDENTIAL_FRAGMENT)?.trim();
  if (linked) {
    try {
      window.sessionStorage.setItem(storageKey, linked);
    } catch {
      // A tab that can't keep it still uses it for this load.
    }
    fragment.delete(OPERATOR_CREDENTIAL_FRAGMENT);
    const rest = fragment.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${rest ? `#${rest}` : ""}`);
    return linked;
  }
  return keptCredential(storageKey);
}

/** The operator credential this tab kept under `storageKey`, without reading the address. `undefined` with none. */
export function keptCredential(storageKey: string = tabCredentialKey()): string | undefined {
  if (!hasWindow()) return undefined;
  try {
    return window.sessionStorage.getItem(storageKey)?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The bearer this page sends: the link's `#fsd-token=…` first, then the copy
 * this tab kept from a link, then a token `fsdev dev` wrote into the page from
 * `fsdev.config.ts`. A link always wins over a token the page carries. Never
 * written to `localStorage`.
 */
export function readBearerToken(): string | undefined {
  const linked = takeLinkedCredential();
  if (linked !== undefined) return linked;
  const injected = readInjectedConfig().bearerToken;
  return typeof injected === "string" && injected.trim() ? injected : undefined;
}

/**
 * The path prefix the page is served under, from its `<base href>`: `""` at the
 * root of its origin, `"/teammates"` when a proxy serves it at `/teammates/`.
 * Prefix the API's `baseUrl` and the page's own addresses with it. `""` with no
 * `window` or no `<base>` element.
 */
export function readBasePath(): string {
  if (!hasWindow() || document.querySelector("base[href]") === null) return "";
  return new URL(document.baseURI).pathname.replace(/\/+$/, "");
}

export function writeUserId(userId: string): void {
  if (!hasWindow()) return;
  window.localStorage.setItem(USER_ID_KEY, userId.trim());
}

/**
 * What a saved session hint belongs to. Every part is load-bearing: the same
 * instance id on a different backend, or under a different operator identity,
 * addresses different sessions.
 */
export type SessionHintScope = {
  /** API base URL the panel is talking to; `undefined` means same-origin. */
  baseUrl: string | undefined;
  userId: string;
  /** The EXACT instance id — never a kind, and never an instance's position. */
  flowId: string;
};

/**
 * Encoded per part, so an id containing the separator cannot collide with a
 * different scope. Instance ids are opaque and this side prescribes no syntax.
 */
function sessionHintKey(scope: SessionHintScope): string {
  return (
    ACTIVE_SESSION_PREFIX +
    [scope.baseUrl ?? "", scope.userId, scope.flowId]
      .map((part) => encodeURIComponent(part))
      .join("|")
  );
}

/** The saved session id for this scope, or `null`. Always revalidate before use. */
export function readSessionHint(scope: SessionHintScope): string | null {
  if (!hasWindow()) return null;
  return window.localStorage.getItem(sessionHintKey(scope)) || null;
}

/** Save (or, with `null`, forget) this scope's session hint. */
export function writeSessionHint(scope: SessionHintScope, sessionId: string | null): void {
  if (!hasWindow()) return;
  const key = sessionHintKey(scope);
  if (sessionId) {
    window.localStorage.setItem(key, sessionId);
  } else {
    window.localStorage.removeItem(key);
  }
}

/**
 * A hint written by an earlier panel, which keyed on the flow kind alone.
 *
 * Offered ONLY for a singleton, whose id and kind are the same string and which
 * therefore has exactly one possible owner. A collection member must never read
 * one: its kind names a family, so the saved session could belong to any peer,
 * and handing it over is exactly the "guess a copy" this design refuses.
 *
 * Like any hint it is revalidated before installation and dropped when that
 * fails. Nothing here migrates a key — it just stops offering one it has proven
 * useless.
 */
export function readLegacySingletonSessionHint(kind: string): string | null {
  if (!hasWindow()) return null;
  return window.localStorage.getItem(ACTIVE_SESSION_PREFIX + kind) || null;
}

/** Forget a legacy kind-keyed hint that failed revalidation. */
export function clearLegacySingletonSessionHint(kind: string): void {
  if (!hasWindow()) return;
  window.localStorage.removeItem(ACTIVE_SESSION_PREFIX + kind);
}

/** Last action dispatched against this exact instance id. */
export function readLastAction(flowId: string): string | null {
  if (!hasWindow()) return null;
  return window.localStorage.getItem(LAST_ACTION_PREFIX + flowId) || null;
}

export function writeLastAction(flowId: string, action: string): void {
  if (!hasWindow()) return;
  window.localStorage.setItem(LAST_ACTION_PREFIX + flowId, action);
}

export function readDebugMode(): boolean {
  if (!hasWindow()) return false;
  return window.localStorage.getItem("fsd.devtool.debugMode") === "true";
}

export function readTraceItemsVisible(): boolean {
  // Default off — inline block detail on the Trace tab is the primary surface.
  // Users can flip this on to show raw trace item rows.
  if (!hasWindow()) return false;
  return window.localStorage.getItem(TRACE_ITEMS_VISIBLE_KEY) === "true";
}

export function writeTraceItemsVisible(visible: boolean): void {
  if (!hasWindow()) return;
  window.localStorage.setItem(TRACE_ITEMS_VISIBLE_KEY, String(visible));
}

/** The query parameter a link to one run carries: `?session=<id>`. */
export const SESSION_ADDRESS_PARAM = "session";

/**
 * The session id the page's address names (`?session=<id>`), or `undefined`.
 * The standalone shell hands it to `DevToolPanel`'s `openSessionId`, so a link
 * such as Shift Manager's *Open trace* opens that run without a paste.
 */
export function readSessionAddress(): string | undefined {
  if (!hasWindow()) return undefined;
  const value = new URLSearchParams(window.location.search).get(SESSION_ADDRESS_PARAM)?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

/** The page meta `fsdev dev --app` writes the DevTool's address into. */
const DEVTOOL_URL_META = "fsdev-devtool-url";

/**
 * The DevTool served beside this page, read from the `fsdev-devtool-url` meta
 * `fsdev dev --app` writes into every page it serves. `undefined` when no
 * DevTool is served (the meta is absent), during a prerender, or when the meta
 * holds anything but an http(s) address. Hide a trace link when it is undefined.
 */
export function readDevtoolUrl(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const value = document.querySelector<HTMLMetaElement>(`meta[name="${DEVTOOL_URL_META}"]`)?.content.trim();
  return value !== undefined && /^https?:\/\//.test(value) ? value : undefined;
}

/**
 * The DevTool address that opens one session: `devtoolUrl` with
 * `?session=<id>` ({@link SESSION_ADDRESS_PARAM}), which the DevTool follows to
 * the session and the flow copy that owns it. With no session, the DevTool
 * itself. When this tab holds an operator credential from a link, the address
 * carries it after the `#` too. `devtoolUrl` must parse as a URL; {@link readDevtoolUrl} only returns
 * one that does.
 */
export function traceHref(devtoolUrl: string, sessionId?: string): string {
  // The DevTool is another origin, with no copy of this tab's credential: a link hands it over.
  const credential = takeLinkedCredential();
  if (sessionId === undefined && credential === undefined) return devtoolUrl;
  const url = new URL(devtoolUrl);
  if (sessionId !== undefined) url.searchParams.set(SESSION_ADDRESS_PARAM, sessionId);
  if (credential !== undefined) url.hash = `${OPERATOR_CREDENTIAL_FRAGMENT}=${encodeURIComponent(credential)}`;
  return url.toString();
}
