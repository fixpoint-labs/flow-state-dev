/** A source file without its comments: a rule that was commented out is no longer in force, so it proves nothing. A scanner for the common languages, not a parser. */

const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;
const C_LIKE = /\.(?:[cm]?[jt]sx?|vue|svelte|jsonc|java|kts?|go|rs|c|cc|cpp|h|hpp|cs|swift|php|scala|dart|proto|groovy|scss|less|tf|sol)$/i;
const HASHED = /\.(?:py|rb|sh|bash|zsh|ya?ml|toml|tf|pl|r|exs?|php|conf|cfg|ini|properties|graphql|ps1)$|(?:^|\/)(?:Dockerfile|Makefile)[^/]*$/i;
const DASHED = /\.(?:sql|lua|hs)$/i;
const MARKED = /\.(?:html?|xml|svg|vue|svelte|md|mdx)$/i;

/** `text` with every comment of `path`'s language as one space. A kind of file it doesn't know comes back as it is. */
export function withoutComments(path: string, text: string): string {
  const slashes = C_LIKE.test(path);
  const stars = slashes || /\.(?:css|sql)$/i.test(path);
  const hashes = HASHED.test(path);
  const dashes = DASHED.test(path);
  const marks = MARKED.test(path);
  if (!stars && !hashes && !dashes && !marks) return text;
  const script = SCRIPT.test(path);
  const [python, lua, php, jsx, styles] = ["py", "lua", "php", "[jt]sx", "(?:sc|le)ss"].map((end) => new RegExp(`\\.${end}$`, "i").test(path));
  // Where words stand in the open, an apostrophe is only an apostrophe.
  const quoted = !marks || script;
  let out = "";
  let at = 0;
  let kept = 0;
  /** How many braces are open in each `${` of the templates around this place. */
  const holes: number[] = [];
  const drop = (end: number) => {
    out += `${text.slice(kept, at)} `;
    at = kept = end === -1 ? text.length : end;
  };
  const after = (mark: string, from: number) => {
    const found = text.indexOf(mark, from);
    return found === -1 ? -1 : found + mark.length;
  };
  const lineEnd = () => text.indexOf("\n", at);
  const template = () => {
    for (; at < text.length; at += 1) {
      if (text[at] === "\\") at += 1;
      else if (text[at] === "`") return void (at += 1);
      else if (text[at] === "$" && text[at + 1] === "{") {
        holes.push(0);
        return void (at += 2);
      }
    }
  };
  while (at < text.length) {
    const char = text[at]!;
    const [before, next] = [text[at - 1] ?? "\n", text[at + 1]];
    if (char === "\\") at += 2;
    // Not `image/*` in the words of a page.
    else if (stars && char === "/" && next === "*" && !(jsx && /\w/.test(before))) drop(after("*/", at + 2));
    // Not the two slashes of an address, nor a line Go reads.
    else if (slashes && char === "/" && next === "/" && before !== ":" && !(styles && before === "(") && !text.startsWith("//go:", at)) drop(lineEnd());
    else if (hashes && char === "#" && /\s/.test(before) && !(php && next === "[")) drop(lineEnd());
    else if (dashes && char === "-" && next === "-") drop(lua && text.startsWith("[[", at + 2) ? after("]]", at) : lineEnd());
    else if (marks && text.startsWith("<!--", at)) drop(after("-->", at + 4));
    else if (python && (text.startsWith('"""', at) || text.startsWith("'''", at))) {
      const end = after(text.slice(at, at + 3), at + 3);
      // Alone at the start of a line it explains the code. Anywhere else it is a value.
      if (/(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, at - 80), at))) drop(end);
      else at = end === -1 ? text.length : end;
    } else if (script && char === "`") {
      at += 1;
      template();
    } else if (holes.length > 0 && (char === "{" || char === "}")) {
      at += 1;
      if (char === "{") holes[holes.length - 1]! += 1;
      else if (holes.at(-1)! > 0) holes[holes.length - 1]! -= 1;
      else {
        holes.pop();
        template();
      }
    } else if (quoted && (char === '"' || char === "'" || char === "`")) at = pastText(text, at, char);
    else if (script && char === "/" && /(?:^|=>|[(,=:[!&|?{};\n]|\breturn)\s*$/.test(text.slice(Math.max(0, at - 12), at))) at = pastPattern(text, at);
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
