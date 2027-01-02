/** What the page puts before the user's words when it sends them to Maker, and how it is read back. Pure, so it can be read without a page. */

const FROM = /^From version (\d+), which is on my screen:\n\n/;
/** The words with the older version they are about, when the newest isn't on screen. */
export const fromVersion = (text: string, older: number | undefined): string => (older === undefined ? text : `From version ${older}, which is on my screen:\n\n${text}`);
/** The version named that way, and the words alone. */
export function readSent(text: string): { readonly about?: string; readonly words: string } {
  const line = FROM.exec(text);
  return line === null ? { words: text } : { about: `About version ${line[1]}`, words: text.slice(line[0].length) };
}
