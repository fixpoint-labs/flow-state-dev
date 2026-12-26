/** Which models may write the next version. */
import { describeModelRoute, GATEWAY_ENV_VARS } from "@flow-state-dev/core/models";

type Env = Record<string, string | undefined>;

/** The models that may, best first. Never one named by the request: its sender could then run any model on this server's keys. */
const KNOWN = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6", "openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"];
/** How many of them one key is tried with. More would keep the user waiting on a key that works for none. */
const PER_KEY = 3;

/**
 * Those this server has keys for, in the order they are tried. A provider's own key hides a gateway's,
 * so the gateway is named too: when the one key is refused, the other still gets its turn.
 */
export function revisers(env: Env = process.env): string[] {
  const gateways = Object.keys(GATEWAY_ENV_VARS).flatMap((name) => [`${name}:openai/gpt-6-sol`, `${name}:openai/gpt-6-luna`]);
  const tried = new Map<string, number>();
  const usable = [...KNOWN, ...gateways].filter((model) => {
    const via = routeOf(model, env);
    // A gateway that already serves the plain names needs no second turn.
    if (via === null || (model.includes(":") && KNOWN.some((plain) => routeOf(plain, env) === via))) return false;
    tried.set(via, (tried.get(via) ?? 0) + 1);
    return tried.get(via)! <= PER_KEY;
  });
  return usable;
}

/** Whose key `model` would run on here, as `describeModelRoute` names it, or null with no key for it. */
export function routeOf(model: string, env: Env = process.env): string | null {
  const route = describeModelRoute(model, env);
  return route.available ? route.via : null;
}

/** With no key at all, the first is still asked: an app can bring models of its own. */
export const orFirst = (models: string[]): string[] => (models.length === 0 ? [KNOWN[0]!] : models);
