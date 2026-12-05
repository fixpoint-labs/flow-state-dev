// FIX-1983 D2.
/**
 * What "the same bug" is, for the Error Reporter.
 *
 * A failure's fingerprint is its flow kind, action, block path, error code and
 * message, with the message's ids, numbers and paths stripped. Two failures
 * with one fingerprint are one report: repeats only raise its count. Two bugs
 * that fail at the same block with the same code and words are merged until
 * someone splits them; that is the decision's known price.
 */
import { sha256Hex } from "../sha256-hex";

/** The parts a fingerprint is made from. */
export interface FingerprintParts {
  readonly flowKind: string;
  readonly actionName: string;
  readonly blockPath?: string;
  readonly code?: string;
  readonly message: string;
}

/** Ordered: paths first (they hold ids and numbers), then ids, then bare numbers. */
const STRIPS: ReadonlyArray<readonly [RegExp, string]> = [
  // A file path, with an optional `:line:col`.
  [/(?:[A-Za-z]:)?(?:\/[\w.@-]+){2,}(?::\d+)*/g, "<path>"],
  // A uuid.
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>"],
  // `0x` hex.
  [/\b0x[0-9a-f]+\b/gi, "<id>"],
  // A prefixed id (`req_…`, `s-…`, `task_…`) whose tail carries a digit.
  [/\b[a-z]{1,12}[_-](?=[\w-]*\d)[\w-]{4,}\b/gi, "<id>"],
  // Long hex or base36 runs with a digit in them.
  [/\b(?=[0-9a-z]*\d)[0-9a-z]{8,}\b/gi, "<id>"],
  // Any other number.
  [/\b\d+(?:\.\d+)?\b/g, "<n>"]
];

/**
 * A message with its ids, numbers and paths taken out, lower-cased, with
 * whitespace collapsed: what is left is the words that say what went wrong.
 */
export function normalizeErrorMessage(message: string): string {
  let text = message;
  for (const [pattern, mark] of STRIPS) text = text.replace(pattern, mark);
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * A failure's fingerprint: a digest of its flow kind, action, block path, code
 * and normalized message.
 */
export async function fingerprintOf(parts: FingerprintParts): Promise<string> {
  return sha256Hex(
    JSON.stringify([parts.flowKind, parts.actionName, parts.blockPath ?? "", parts.code ?? "", normalizeErrorMessage(parts.message)]),
    16
  );
}
