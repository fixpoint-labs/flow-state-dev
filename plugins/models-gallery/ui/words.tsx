/** Small pieces both screens say things with. */
import { type ReactNode, useCallback, useState } from "react";
import type { Shown } from "./api";
import { type Model, ownKeyServes } from "./rules";

export const day = (at: number, month: "long" | "short" = "long", timeZone?: "UTC") => new Date(at).toLocaleDateString("en-US", { day: "numeric", month, year: "numeric", timeZone });
export const list = (words: readonly string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const usd = (amount: number) => `$${amount >= 0.1 || amount === 0 ? amount.toFixed(2) : Number(amount.toPrecision(2))}`;
export const price = ({ price: [read, written] }: Model) => `${usd(read)} / ${usd(written)}`;
export const tokens = (count: number) => (count >= 1e6 ? `${Number((count / 1e6).toFixed(1))}M` : `${Math.round(count / 1e3)}K`);

/** The makers Workstation can use with a key of their own. */
const OWN: Readonly<Record<string, string>> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google" };
/** Why a model can't be added with the keys there are, or `null` when it can. */
export function why(model: Shown): { readonly short: string; readonly long: string } | null {
  const { id, name, served, vercel } = model;
  if (served.id !== null) return null;
  if (served.unread) return { short: "Not checked", long: `Only ${served.via} could serve ${name} here, and its list of models didn't load. Press Refresh on the gallery's first page to check again.` };
  if (served.via !== null) return { short: "Not on your gateway", long: `Your only key that could serve ${name} is ${served.via}'s, and it doesn't list this model. An OpenRouter key would reach it.` };
  const own = ownKeyServes(model) ? OWN[id.slice(0, id.indexOf("/"))] : undefined;
  const keys = [...(own === undefined ? [] : [own]), "OpenRouter", ...(vercel === null ? [] : ["Vercel AI Gateway"])];
  const last = keys.pop();
  return { short: "Needs a key", long: `None of your keys reach ${name}. ${/^[AO]/.test(keys[0] ?? last!) ? "An" : "A"} ${keys.length === 0 ? "" : `${keys.join(", ")} or `}${last} key would.` };
}

export function Tag({ tone, children }: { tone: "new" | "on" | "wait"; children: ReactNode }) {
  return <span className="mg-tag" data-tone={tone}>{children}</span>;
}
export function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
}
export const SettingsLink = ({ children }: { children: ReactNode }) => <a href="?screen=settings">{children}</a>;

/** A choice this browser remembers. */
export function useKept(key: string, first: string): readonly [string, (next: string) => void] {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) ?? first;
    } catch {
      return first;
    }
  });
  const keep = useCallback(
    (next: string) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        // Not remembered: the choice still holds while the page is open.
      }
    },
    [key],
  );
  return [value, keep];
}
