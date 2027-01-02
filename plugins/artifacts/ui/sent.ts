/** What the page puts before the user's words when it sends them to Maker, and how it is read back. Pure, so it can be read without a page. */

const FROM = /^From version (\d+), which is on my screen:\n\n/;
/** The words with the older version they are about, when the newest isn't on screen. */
export const fromVersion = (text: string, older: number | undefined): string => (older === undefined ? text : `From version ${older}, which is on my screen:\n\n${text}`);
const ANSWER = "Answer with one call of answerComments. ";
/** What the user's comments are sent with, up to their own words. */
const COMMENTS = /^Change artifact \S+, starting from its newest version[^\n]* Answer with one call of answerComments\. [^\n]*\n\n/;
/** `text`, with the part of the document each comment in it is about right over that comment. */
function withParts(text: string): string {
  const line = COMMENTS.exec(text)?.[0];
  if (line === undefined) return text;
  const parts = line.slice(line.indexOf(ANSWER) + ANSWER.length).trim();
  let words = text.slice(line.length);
  let [from, to] = [0, 0];
  for (let n = 1; parts.startsWith(`${n}: `, from); n += 1) {
    const next = parts.slice(from).search(new RegExp(` ${n + 1}: (?:In the |On the whole document)`));
    const part = parts.slice(from + `${n}: `.length, next < 0 ? undefined : from + next).replace(/\.$/, "");
    const gap = n === 1 ? 0 : words.indexOf(`\n\n${n}. `, to);
    if (gap < 0) break;
    const at = n === 1 ? 0 : gap + 2;
    const over = `${n === 1 && next < 0 ? "" : `${n}. `}${part}:\n`;
    words = words.slice(0, at) + over + words.slice(at + `${n}. `.length);
    to = at + over.length;
    if (next < 0) break;
    from += next + 1;
  }
  return words;
}
/** The version named that way, and the words alone. */
export function readSent(text: string): { readonly about?: string; readonly words: string } {
  const line = FROM.exec(text);
  return line === null ? { words: withParts(text) } : { about: `About version ${line[1]}`, words: text.slice(line[0].length) };
}
