/** Long texts in short: the first words of one, without its marks, and what a coding review is made of. Pure. */

/** Longer than this isn't read at a glance, so it starts folded. */
export const isLong = (text: string) => text.length > 320 || text.trim().split("\n").length > 6;

/** The text without Markdown's marks, on one line. Code is left out, unless there is nothing else. */
export function plain(text: string): string {
  const prose = text.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[^]*?(?:^[ \t]*\1[^\n]*$|(?![^]))/gm, " ");
  return (prose.trim() === "" ? text : prose)
    .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+•]|\d+[.)])[ \t]+/gm, "")
    .replace(/^[ \t|:-]+$/gm, " ")
    .replace(/\*\*|~~|`+|(?<!\w)[*_](?=\S)|(?<=\S)[*_](?!\w)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
/** Its first words, cut between two of them. */
export function gist(text: string, most = 200): string {
  const line = plain(text);
  if (line.length <= most) return line;
  const cut = line.slice(0, most);
  const end = cut.lastIndexOf(" ");
  return `${(end > most * 0.6 ? cut.slice(0, end) : cut).replace(/[\s,;:.]+$/, "")}…`;
}
/** Quotes are drawn in two ways, and a copied sentence may have either. */
const same = (text: string) => plain(text).replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const FIRST = "accept|add|answer|approve|choose|close|confirm|decide|delete|enter|fill|give|grant|install|mark|merge|pay|pick|provide|raise|reject|remove|rename|reply|restart|review|send|set|sign|tell|turn";
/** A question, an order, or words that say it waits for you. An invitation to look at something is none of these. */
const ASKS = new RegExp(`\\?["')\\]]*$|^(?:(?:also|first|next|now|then|please),? )*(?:${FIRST})\\b|\\byou (?:need|have|must|still need)\\b(?! (?:not|no)\\b)|\\b(?:needs?|waits? (?:for|on)|waiting (?:for|on)) your?\\b`, "i");
/**
 * `sentence`, when `text` holds it word for word and it does ask for something. Else "". A model picked it, and
 * models call a plain report a request too, so its word alone isn't enough.
 */
export function quotedIn(text: string, sentence: string): string {
  const said = plain(sentence).replace(/^["“'‘]+(?=[^]*["”'’]$)|(?:…|\.\.\.)$/g, "").trim();
  return said !== "" && same(text).includes(same(said)) && ASKS.test(same(said)) ? said : "";
}
/** A heading made of words that may be a whole page. */
export const titleOf = (text: string) => gist(text, 110);

/** What a coding run asks you to look at. Workstation sends it as one text: what was asked, what the run says it did, then its commits. */
export interface Review {
  readonly asked?: string;
  readonly said?: string;
  /** Its commits, the files it changed and its pull request. */
  readonly work: string;
}
export function reviewOf(prompt: string): Review {
  const commits = [...prompt.matchAll(/^(?:\d+ commits? (?:this round:|on .+:)|The run's commits couldn't be read)/gm)].at(-1)?.index ?? prompt.length;
  // Both kinds of heading stand together when there was more than one round.
  const round = prompt.slice(0, commits).search(/^\d+ commits? this round:\n(?:- .*\n)*$/m);
  const at = round === -1 ? commits : round;
  const asked = /^Asked: /m.exec(prompt.slice(0, at));
  if (asked === null) return { work: prompt.trim() };
  const about = prompt.slice(asked.index + asked[0].length, at);
  const said = about.lastIndexOf("\nThe run's summary: ");
  const goal = (said === -1 ? about : about.slice(0, said)).trim();
  // What comes first is about its pull request, or why the last try to merge failed.
  return {
    ...(goal === "" ? {} : { asked: goal }),
    ...(said === -1 ? {} : { said: about.slice(said + "\nThe run's summary: ".length).trim() }),
    work: `${prompt.slice(0, asked.index)}${prompt.slice(at)}`.replace(/\n+Accept the changes, or ask for changes in words\.\s*$/, "").trim(),
  };
}
