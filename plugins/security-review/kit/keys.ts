/** Keys and passwords in source: found by exact patterns here, and hidden before anything is stored, shown or read by a model. */

import { createHash } from "node:crypto";

/** The half of an AWS key that names it. The other half is the secret. */
export const KEY_ID = "AWS access key ID";
/** Formats that are only ever a real key. */
const KNOWN: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: KEY_ID, pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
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
const NAME = "(?:pass(?:word|wd|phrase)?|secret|token|api[_-]?key|private[_-]?key|credential)[\\w-]*";
/** The start of what a quoted value follows: `secret = `, `secret: string = `, `env.SECRET || `, `x = env.Y ?? `, `getenv("SECRET", `. */
const NAMED = new RegExp(
  `((?:${NAME}["'\`]?\\]?\\s*(?::\\s*string\\s*)?[:=]\\s*(?:[\\w.]{1,60}\\s*(?:\\|\\||\\?\\?|\\bor\\b)\\s*)?|${NAME}["'\`]?\\]?\\)?\\s*(?:\\|\\||\\?\\?|\\bor\\b)\\s*|(?:get|env|getenv|fetch)\\(\\s*["'][\\w-]*${NAME}["']\\s*,\\s*))(["'\`])((?:(?!\\2|\\n|\\$\\{).){6,})\\2`,
  "gi",
);
/** `DB_PASSWORD=value`, as a shell script has it. */
const IN_SHELL = /^(\s*(?:export\s+)?[A-Z0-9_]*(?:PASS|SECRET|TOKEN|KEY|CREDENTIAL)[A-Z0-9_]*=)([^\s"'`$();]{6,})/gm;
const SIGNED = /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{4,}|(?<=\bBearer )[\w.~+/-]{16,}/g;

export const HIDDEN = "[hidden]";
export interface Key {
  readonly name: string;
  /** A one-way fingerprint, to tell one key from another. */
  readonly mark: string;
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
      if (!/EXAMPLE/.test(found)) keys.push({ name, mark: createHash("sha256").update(found).digest("hex").slice(0, 12), line: lineAt(hidden, at) });
      return `${HIDDEN}${"\n".repeat(found.split("\n").length - 1)}`;
    });
  }
  hidden = hidden.replace(SIGNED, HIDDEN).replace(IN_ADDRESS, `$1${HIDDEN}`).replace(IN_SHELL, `$1${HIDDEN}`).replace(NAMED, (_all, before: string, mark: string) => `${before}${mark}${HIDDEN}${mark}`);
  return { text: hidden, keys: keys.sort((a, b) => a.line - b.line) };
}
