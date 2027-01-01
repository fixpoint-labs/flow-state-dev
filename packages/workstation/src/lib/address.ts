/**
 * The page's address: what is open, so a reload, a link or Back reopens it.
 * `?worker=<id>` for the teammate that is open, on its main session unless
 * `&session=<id>` names another of its sessions (devtool's
 * `SESSION_ADDRESS_PARAM`, so links agree across apps). While a task's popup is
 * open, `&task=<id>` names the task and `session` the one that filed it. A
 * message's popup is not in the address.
 * `?screen=` names a screen open in the conversation's place: `settings` or `plugins`; with
 * `settings`, `&section=` names the section open on it (`team` when it names none).
 * `?page=<key>`, with `&item=<id>` when it was opened on one thing, names a plugin's page open there.
 * `&tab=<key>`, beside the teammate, names the tab open over its conversation, a plugin's or `conversation`, and `&item=<id>`
 * then what that tab was opened on.
 * `&plugins=preview` is a one-off request from another window (the desktop, after
 * it stages a dropped pack): the Plugins screen opens its install dialog at that
 * preview, and the request leaves the address once read.
 * `?state=&code=` (or `error=`) is a connector's service sending the browser back from its sign-in page:
 * the Plugins screen opens and takes it off the address.
 */
import { SESSION_ADDRESS_PARAM } from "@flow-state-dev/devtool/react";

/** What the address names. */
export interface Address {
  worker?: string;
  session?: string;
  task?: string;
  screen?: string;
  /** A plugin's page, by its key in the `pages` slot. */
  page?: string;
  /** The tab open over the teammate's conversation. */
  tab?: string;
  /** The thing the page, or else the tab, was opened on. */
  item?: string;
}

/** How a write lands in history: a user's pick adds a Back step; a default or a fallback does not. */
export type AddressWrite = "push" | "replace";

const WORKER = "worker";
const TASK = "task";
const SCREEN = "screen";
const PAGE = "page";
const TAB = "tab";
const ITEM = "item";

const param = (search: URLSearchParams, name: string) => search.get(name)?.trim() || undefined;

/** The address the page is on now. A task without its session names nothing, nor does an item without its page or tab. */
export function readAddress(): Address {
  const search = new URLSearchParams(window.location.search);
  const session = param(search, SESSION_ADDRESS_PARAM);
  const task = param(search, TASK);
  const screen = signInAnswer(search) === undefined ? param(search, SCREEN) : PLUGINS;
  const named: Address = session === undefined ? { worker: param(search, WORKER) } : { worker: param(search, WORKER), session, ...(task === undefined ? {} : { task }) };
  const page = param(search, PAGE);
  // A screen and a page take the same place: a screen wins an address that names both.
  if (screen !== undefined) return { ...named, screen };
  if (page !== undefined) return { ...named, page, item: param(search, ITEM) };
  const tab = param(search, TAB);
  return tab === undefined ? named : { ...named, tab, item: param(search, ITEM) };
}

/** Put `address` in the page's address, leaving any other parameter alone. Writes nothing when it is already there. */
export function writeAddress(address: Address, how: AddressWrite): void {
  const url = new URL(window.location.href);
  const set = (name: string, value: string | undefined) => (value === undefined ? url.searchParams.delete(name) : url.searchParams.set(name, value));
  set(WORKER, address.worker);
  set(SESSION_ADDRESS_PARAM, address.session);
  set(TASK, address.task);
  set(SCREEN, address.screen);
  set(PAGE, address.page);
  set(TAB, address.tab);
  set(ITEM, address.item);
  // Settings keeps its own section in the address (`writeSettingsSection`); any other place drops it.
  if (address.screen !== "settings") url.searchParams.delete(SECTION);
  if (url.href === window.location.href) return;
  if (how === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(window.history.state, "", url);
}

const PLUGINS = "plugins";
const SECTION = "section";

/** The Settings section the address names, read once. Pure: a state initializer can read it. */
export const settingsSection = (): string | undefined => param(new URLSearchParams(window.location.search), SECTION);

/** Put the open Settings section in the address, in place: a reload or a link opens it again, with no Back step. */
export function writeSettingsSection(section: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set(SECTION, section);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
}

/**
 * Whether the address requests the Plugins screen open at the staged preview (`plugins=preview`),
 * read once. Pure: a state initializer can read it.
 */
export function pluginsRequest(): "preview" | undefined {
  return new URLSearchParams(window.location.search).get(PLUGINS) === "preview" ? "preview" : undefined;
}

/** Take the Plugins request off the address, so a reload doesn't preview again. */
export function clearPluginsRequest(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(PLUGINS)) return;
  url.searchParams.delete(PLUGINS);
  window.history.replaceState(window.history.state, "", url);
}

/** What a service's sign-in page sent the browser back with (OAuth), for the connector its `state` starts with. */
export interface SignInAnswer {
  connector: string;
  state: string;
  /** Unset when the service gave none: the person said no, or it failed. */
  code?: string;
  issuer?: string;
}

function signInAnswer(search: URLSearchParams): SignInAnswer | undefined {
  const state = param(search, "state");
  const connector = state === undefined ? undefined : /^([a-z0-9-]+)\.[0-9a-f-]{36}$/i.exec(state)?.[1];
  const code = param(search, "code");
  if (state === undefined || connector === undefined || (code === undefined && !search.has("error"))) return undefined;
  const issuer = param(search, "iss");
  return { connector, state, ...(code === undefined ? {} : { code }), ...(issuer === undefined ? {} : { issuer }) };
}

/** Take a sign-in's answer off the address, so a reload or Back never sends it again. */
export function takeSignInAnswer(): SignInAnswer | undefined {
  const url = new URL(window.location.href);
  const answer = signInAnswer(url.searchParams);
  if (answer === undefined) return undefined;
  for (const name of ["state", "code", "iss", "error", "error_description", "error_uri"]) url.searchParams.delete(name);
  window.history.replaceState(window.history.state, "", url);
  return answer;
}

/**
 * The address that asks for the Plugins screen at the staged preview (the desktop's, after a pack
 * is opened), from the page's address `href`: its own parameters are kept, so the teammate that was
 * open is open again when the person leaves Plugins.
 */
export function pluginPreviewAddress(href: string): string {
  const url = new URL(href);
  url.searchParams.set(SCREEN, "plugins");
  url.searchParams.delete(PAGE);
  url.searchParams.delete(TAB);
  url.searchParams.delete(ITEM);
  url.searchParams.set(PLUGINS, "preview");
  return `${url.pathname}${url.search}`;
}
