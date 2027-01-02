/**
 * The Settings screen's Accounts: the install's keys, each under the one job it does, with what was used
 * of it, and the order model calls try the accounts in.
 */
import { useState, type ReactNode } from "react";
import { useView } from "@flow-state-dev/react";
import type { KeysAnswer, ListedKey } from "@flow-state-dev/app/react";
import { harnessReadinessViewRef } from "@flow-state-dev/harness-manager/browser";
import { tokenCount } from "@flow-state-dev/ui/components/spend.tsx";
import { workerUsageView } from "@flow-state-dev/workforce/browser";
import { ArrowDownIcon, ArrowUpIcon, GripVerticalIcon } from "lucide-react";
import { useAppClient } from "../app";
import { adminKeysView } from "../../server/admin-ref.ts";
import { ROUTES, routeOfKey } from "../../server/work-models.ts";
import { moved } from "../lib/moved";
import { SEARCH_KEYS } from "../lib/search-keys";
import { HARNESS_STATUS_WORDS, harnessCredentialWords, harnessState } from "../lib/harness";
import { cn } from "../lib/utils";
import { ScreenSection } from "./AppScreen";
import { KeyRow } from "./KeyRow";
import { ROUTE_LABELS } from "./ModelFields";
import { plain } from "./TeammateForms";
import { Loading } from "../../plugin-ui/parts";

/** The order the Direct API section holds, for the rows that draw it. */
export interface OrderDraft {
  readonly order: readonly string[];
  /** Absent where the order can't be changed here. */
  readonly onOrder?: (next: readonly string[]) => void;
}

/** The harness kit's readiness view: which coding agents can run, and what each signs in with. */
const READINESS_VIEW = harnessReadinessViewRef("harnesses");

/** Each coding agent's own key, by the agent it belongs to. */
const HARNESS_OF_KEY: Readonly<Record<string, string>> = { CLAUDE_CODE_API_KEY: "claude-code", CODEX_API_KEY: "codex", CURSOR_API_KEY: "cursor" };

/** Who a model call made with each key is asked of, as a usage record names them. */
const PROVIDER_OF_KEY: Readonly<Record<string, string>> = { OPENAI_API_KEY: "openai", ANTHROPIC_API_KEY: "anthropic", GOOGLE_GENERATIVE_AI_API_KEY: "google", AI_GATEWAY_API_KEY: "vercel", OPENROUTER_API_KEY: "openrouter" };

/** How far back the tokens beside each key go, in UTC days ending today. */
const USAGE_DAYS = 30;

/** What each account was used for, as the usage view answers it. */
type AccountUsage = NonNullable<ReturnType<typeof useView<typeof workerUsageView>>["value"]>["accounts"][number];

const tokensOf = (used: readonly AccountUsage[]) => used.reduce((sum, { tokens }) => sum + tokens.input + tokens.output, 0);
/** `used` in words. Runs that reported no tokens are said, so an unknown count never reads as none. */
const usedText = (used: readonly AccountUsage[]) => {
  const tokens = tokensOf(used);
  const unreported = used.some((each) => each.unreported > 0);
  return tokens === 0 && unreported ? "tokens not reported" : `${tokenCount(tokens)} tokens${unreported ? ", some runs not reported" : ""}`;
};

/**
 * What one key's row says was used: `now`, by the key set today (or a coding agent's sign-in when none
 * is), and `earlier`, one line per other key or sign-in that was used in the period.
 */
function usageOf(entry: ListedKey, accounts: readonly AccountUsage[]): { now: string; earlier: string[] } {
  const harness = HARNESS_OF_KEY[entry.name];
  const provider = PROVIDER_OF_KEY[entry.name];
  const mine = accounts.filter((each) => (harness === undefined ? each.harness === null && provider !== undefined && each.provider === provider : each.harness === harness));
  /** A coding agent's runs with no key named: on its sign-in, unless it said they were billed to a key. */
  const signedIn = (each: AccountUsage) => harness !== undefined && each.key === null && each.billing !== "api-key";
  const current = (each: AccountUsage) => each.key === entry.ending && (entry.from === null ? signedIn(each) : !signedIn(each));
  const now = mine.filter(current);
  const named = entry.ending === null ? "" : `…${entry.ending}`;
  const paidBy = (each: AccountUsage) => (each.key !== null ? `…${each.key}, another key` : signedIn(each) ? "Its sign-in" : "Key not known");
  const others = mine.filter((each) => !current(each));
  const earlier = [...new Set(others.map(paidBy))].map((by) => `${by} · ${usedText(others.filter((each) => paidBy(each) === by))}`);
  const counted = now.length > 0 ? usedText(now) : entry.from !== null ? "0 tokens" : "";
  return { now: [named, counted].filter(Boolean).join(" · "), earlier };
}

/** Draws the key rows of one account in the order, or says why it has none. */
type KeyEntries = (route: string) => ReactNode;

/**
 * The install's keys, each under the one job it does: `keyEntries` draws the Direct API section's keys
 * model calls use, under each account in the order; `harnesses`, the coding agents, each on its own
 * sign-in or key; `webSearch`, the search providers'; `others`, the rest. `keysSet` names the keys that are set, for the Models section to
 * say which a model lacks.
 */
export function useAccounts(coding: boolean, onSaved: () => void): { description: ReactNode; keyEntries: KeyEntries; /** The names of the keys that are set, once read. */ keysSet: ReadonlySet<string> | undefined; harnesses: ReactNode; webSearch: ReactNode; others: ReactNode } {
  const { client, pollIntervalMs } = useAppClient();
  const read = useView(adminKeysView, {} as never, { client, pollIntervalMs });
  // Coding off serves no such view.
  const agents = useView(READINESS_VIEW, {}, { client, pollIntervalMs, enabled: coding }).value;
  const answer = read.value as KeysAnswer | undefined;
  const file = answer?.keyFile;
  // Undefined until read, so a key shows no count rather than none used.
  const used = useView(workerUsageView, { days: USAGE_DAYS }, { client, pollIntervalMs }).value?.accounts;
  const unknown = used?.filter((each) => each.harness === null && each.provider === null && tokensOf([each]) > 0) ?? [];
  const changed = () => {
    read.refresh();
    onSaved();
  };
  const entries = (wanted: (name: string) => boolean, more?: (entry: ListedKey) => { signIn?: string; note?: string }) =>
    answer === undefined ? read.stale ? (
      <p className="text-sm text-text-3">The keys didn't load: {read.failure?.message ?? "no answer"}</p>
    ) : (
      <Loading label="Loading the keys" />
    ) : (
      <ul className="flex flex-col divide-y divide-border">
        {answer.keys.filter((key) => wanted(key.name)).map((key) => (
          <KeyRow key={key.name} entry={key} {...more?.(key)} {...(used === undefined || routeOfKey(key.name) === undefined && !(key.name in HARNESS_OF_KEY) ? {} : { usage: usageOf(key, used) })} onSaved={changed} />
        ))}
      </ul>
    );
  /** What an agent with no key of its own here runs on, and what to do when it can't run. */
  const signInOf = ({ name, from }: ListedKey): { signIn?: string; note?: string } => {
    if (from !== null) return {};
    if (!coding) return { signIn: "Coding is off" };
    const agent = agents?.find((entry) => entry.harness === HARNESS_OF_KEY[name]);
    if (agent === undefined) return { signIn: agents === undefined ? "Checking…" : undefined };
    if (agent.ready) return { signIn: harnessCredentialWords(agent) ?? HARNESS_STATUS_WORDS.ready };
    return harnessState(agent) === "unknown" ? { signIn: HARNESS_STATUS_WORDS.unknown } : { signIn: "Not set up", note: [agent.reason, agent.remedy].filter(Boolean).join(". ") };
  };
  return {
    description: (
      <>
        The keys your teammates' replies and other model calls use. Accounts are tried from the top: when one is out of budget, the next is asked for the same model. Keys are saved in this folder's key file{file ? <>, <code className="font-mono text-xs">{file}</code>,</> : null} which every app opened on this folder shares. Workstation shows only the last four characters of a saved key. Beside each is what you used of it in the last {USAGE_DAYS} days.{unknown.length === 0 ? null : ` Another ${usedText(unknown)} can't be placed on a key: they were used before Workstation kept count by key, or in a run that was cut off.`}
      </>
    ),
    keyEntries: (route) => entries((name) => routeOfKey(name) === route),
    keysSet: answer === undefined ? undefined : new Set(answer.keys.filter((key) => key.from !== null).map((key) => key.name)),
    harnesses: (
      <ScreenSection title="Harnesses" description={`The coding agents. Each runs on its own key when one is set here, else on its own sign-in on this machine. None ever uses a key from Direct API. Beside each is what you used of it in the last ${USAGE_DAYS} days.`}>
        {entries((name) => name in HARNESS_OF_KEY, signInOf)}
      </ScreenSection>
    ),
    webSearch: (
      <ScreenSection title="Web search" description="Researcher searches the web with one of these providers: set the key of one you have an account with. Without any, it can only fetch pages it has an address for. When more than one is set, the first listed is used. A provider may bill its usage to your account there; Workstation signs up for none.">
        {entries((name) => name in SEARCH_KEYS)}
      </ScreenSection>
    ),
    others: (
      <ScreenSection title="Other services" description="Keys that no model call uses: GitHub's, and those your plugins ask for.">
        {entries((name) => routeOfKey(name) === undefined && !(name in HARNESS_OF_KEY) && !(name in SEARCH_KEYS))}
      </ScreenSection>
    ),
  };
}

/**
 * The accounts model calls go to, in the order they are tried, each with its keys. Drag one by its
 * heading, or use its arrows. One taken out is never asked; the last one in the order stays.
 */
export function RouteOrder({ order, onOrder, keyEntries }: OrderDraft & { keyEntries: KeyEntries }) {
  const [dragged, setDragged] = useState<string>();
  const move = (route: string, to: number) => onOrder?.(moved(order, route, to));
  const out = ROUTES.filter((route) => !order.includes(route));
  const labelOfRoute = (route: string) => ROUTE_LABELS[route] ?? route;
  const small = cn(plain, "text-xs disabled:opacity-40");
  return (
    <div className="flex flex-col gap-3">
      <ol aria-label="Order" className="flex flex-col gap-3">
        {order.map((route, at) => (
          <li
            key={route}
            data-route={route}
            className={cn("rounded-md border border-border p-3", dragged === route && "opacity-50")}
            onDragOver={(e) => {
              if (dragged !== undefined) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged !== undefined && dragged !== route) move(dragged, at);
              setDragged(undefined);
            }}
          >
            {/* Only the heading drags: a draggable ancestor would take text selection from the key fields. */}
            <div draggable={onOrder !== undefined} onDragStart={(e) => (e.dataTransfer?.setData("text/plain", route), setDragged(route))} onDragEnd={() => setDragged(undefined)} className={cn("flex items-center gap-2", onOrder !== undefined && "cursor-grab")}>
              <GripVerticalIcon aria-hidden className="size-4 text-text-3" />
              <span className="font-mono text-xs text-text-3">{at + 1}</span>
              <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">{labelOfRoute(route)}</h3>
              <button type="button" className={small} disabled={onOrder === undefined || at === 0} onClick={() => move(route, at - 1)} aria-label={`Move ${labelOfRoute(route)} up`}>
                <ArrowUpIcon aria-hidden className="size-3.5" />
              </button>
              <button type="button" className={small} disabled={onOrder === undefined || at === order.length - 1} onClick={() => move(route, at + 1)} aria-label={`Move ${labelOfRoute(route)} down`}>
                <ArrowDownIcon aria-hidden className="size-3.5" />
              </button>
              <button type="button" className={small} disabled={onOrder === undefined || order.length === 1} onClick={() => onOrder?.(order.filter((each) => each !== route))} aria-label={`Never ask ${labelOfRoute(route)}`}>
                Never ask
              </button>
            </div>
            <div className="mt-3 pl-6">{keyEntries(route)}</div>
          </li>
        ))}
      </ol>
      {out.map((route) => (
        <div key={route} data-route-out={route} className="rounded-md border border-dashed border-border p-3">
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 flex-1 text-sm font-medium text-text-2">{labelOfRoute(route)}</h3>
            <span className="text-xs text-text-3">Never asked</span>
            <button type="button" className={small} disabled={onOrder === undefined} onClick={() => onOrder?.([...order, route])} aria-label={`Ask ${labelOfRoute(route)} again`}>
              Ask again
            </button>
          </div>
          <div className="mt-3 pl-6">{keyEntries(route)}</div>
        </div>
      ))}
    </div>
  );
}
