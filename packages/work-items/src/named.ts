/** Whether something a user typed names an item, so that a model can't act on one they didn't mean. */
import type { WorkItemRecord } from "./record";

/** Words that say nothing about which item it is. */
const SMALL_WORDS = new Set("a an and for from in it its my of on or our that the this to with".split(" "));

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether `message` names `record`: by its key, by the number its key ends in, or by every word of
 * the title that counts in chat. That's never a title a model wrote later: text a model read could
 * have it rename one item to what the user calls another.
 */
export function namesItem(message: string, record: Pick<WorkItemRecord, "type" | "key" | "spokenTitle">): boolean {
  const said = new Set(wordsOf(message));
  const key = record.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(?<![\\p{L}\\p{N}])${key}(?![\\p{L}\\p{N}])`, "iu").test(message)) return true;
  // The `412` of `acme/api/412`, never the last digit of a key like `k2m7`.
  const number = /(?:^|[/#-])(\d+)$/.exec(record.key)?.[1];
  if (number !== undefined && said.has(number)) return true;
  const typeWords = new Set(wordsOf(record.type));
  const title = wordsOf(record.spokenTitle ?? "").filter((word) => !SMALL_WORDS.has(word) && !typeWords.has(word));
  return title.length > 0 && title.every((word) => said.has(word));
}
