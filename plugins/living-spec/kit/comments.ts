/** A source file without its comments: a rule that was commented out is no longer in force, so it proves nothing. */

const C_LIKE = /\.(?:[cm]?[jt]sx?|jsonc|java|kts?|go|rs|c|cc|cpp|h|hpp|cs|swift|php|scala|dart|proto|groovy|scss|less)$/i;
const HASHED = /\.(?:py|rb|sh|bash|zsh|ya?ml|toml|tf|pl|r|ex|exs|php|conf|graphql)$|(?:^|\/)(?:Dockerfile|Makefile)[^/]*$/i;
const DASHED = /\.(?:sql|lua)$/i;
const MARKED = /\.(?:html?|xml|svg|vue|svelte|md|mdx)$/i;

/** `text` with every comment of `path`'s language as one space. A kind of file it doesn't know comes back as it is. */
export function withoutComments(path: string, text: string): string {
  const slashes = C_LIKE.test(path) || /\.(?:vue|svelte)$/i.test(path);
  const stars = slashes || /\.(?:css|sql)$/i.test(path);
  const hashes = HASHED.test(path);
  const dashes = DASHED.test(path);
  const marks = MARKED.test(path);
  if (!slashes && !stars && !hashes && !dashes && !marks) return text;
  const quoted = !marks;
  let out = "";
  let at = 0;
  let kept = 0;
  const skipTo = (end: number) => {
    out += `${text.slice(kept, at)} `;
    at = kept = end === -1 ? text.length : end;
  };
  const after = (mark: string, from: number) => {
    const found = text.indexOf(mark, from);
    return found === -1 ? -1 : found + mark.length;
  };
  while (at < text.length) {
    const char = text[at]!;
    const next = text[at + 1];
    if (char === "\\") at += 2;
    else if (stars && char === "/" && next === "*") skipTo(after("*/", at + 2));
    // Not the two slashes of an address.
    else if (slashes && char === "/" && next === "/" && text[at - 1] !== ":") skipTo(text.indexOf("\n", at));
    else if (hashes && char === "#" && (at === 0 || /\s/.test(text[at - 1]!))) skipTo(text.indexOf("\n", at));
    else if (dashes && char === "-" && next === "-") skipTo(text.indexOf("\n", at));
    else if (marks && text.startsWith("<!--", at)) skipTo(after("-->", at + 4));
    else if (quoted && (char === '"' || char === "'" || char === "`")) at = pastText(text, at, char);
    else if (slashes && char === "/" && /(?:^|[(,=:[!&|?{};\n]|\breturn)\s*$/.test(text.slice(Math.max(0, at - 12), at))) at = pastPattern(text, at);
    else at += 1;
  }
  return out + text.slice(kept);
}

/** Past the text in quotes that opens at `from`. Only a backtick's goes on over a line end, so a stray apostrophe hides one line at most. */
function pastText(text: string, from: number, quote: string): number {
  for (let at = from + 1; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === quote) return at + 1;
    else if (text[at] === "\n" && quote !== "`") return at;
  }
  // Never closed: it wasn't one.
  return from + 1;
}

/** Past the regular expression that opens at `from`: slashes and stars in it start no comment. */
function pastPattern(text: string, from: number): number {
  let listed = false;
  for (let at = from + 1; at < text.length && text[at] !== "\n"; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === "[") listed = true;
    else if (text[at] === "]") listed = false;
    else if (text[at] === "/" && !listed) return at + 1;
  }
  return from + 1;
}
