/** Keys and passwords in source: found by exact patterns here, and hidden before anything is stored, shown or read by a model. */

/** Formats that are only ever a real key. */
const KNOWN: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "AWS access key", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { name: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g },
  { name: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{20,}/g },
  { name: "Stripe live key", pattern: /\b[sr]k_live_[A-Za-z0-9]{16,}\b/g },
  { name: "Google API key", pattern: /\bAIza[A-Za-z0-9_-]{35}/g },
  { name: "Anthropic key", pattern: /\bsk-ant-[A-Za-z0-9_-]{24,}/g },
  { name: "OpenAI key", pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { name: "Private key", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$)/g },
];
/** A password inside an address, and a value given to a name that says it is secret. These may be harmless, so a model or the user judges them. */
const IN_ADDRESS = /(\b[a-z][a-z0-9+]*:\/\/[^\s:/@"'`]+:)([^\s@"'`$<{]+)(?=@)/gi;
const NAMED = /((?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?key|credential)[\w-]*["'`]?\s*[:=]\s*)(["'`])([^"'`\s$<{]{6,})\2/gi;

export const HIDDEN = "[hidden]";
export interface Key {
  readonly name: string;
  readonly line: number;
}

const lineAt = (text: string, at: number) => text.slice(0, at).split("\n").length;
/** `text` with every key and likely password hidden, its lines kept where they were, and the keys that need no judging. */
export function hideKeys(text: string): { text: string; keys: Key[] } {
  const keys: Key[] = [];
  let hidden = text;
  for (const { name, pattern } of KNOWN) {
    hidden = hidden.replace(pattern, (found, ...rest) => {
      // Documentation keys, like AWS's own AKIAIOSFODNN7EXAMPLE, open nothing.
      const at = rest.find((one): one is number => typeof one === "number")!;
      if (!/EXAMPLE/.test(found)) keys.push({ name, line: lineAt(hidden, at) });
      return `${HIDDEN}${"\n".repeat(found.split("\n").length - 1)}`;
    });
  }
  hidden = hidden.replace(IN_ADDRESS, `$1${HIDDEN}`).replace(NAMED, (_all, before: string, mark: string) => `${before}${mark}${HIDDEN}${mark}`);
  return { text: hidden, keys: keys.sort((a, b) => a.line - b.line) };
}
