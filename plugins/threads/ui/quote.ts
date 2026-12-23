/** How a thread's first message carries the reply it is about. The server half reads it too, so it imports nothing. */

const ABOUT = "About this reply of yours:";

/** A thread's first message: the whole reply as a quote, then what the user wrote. */
export const withQuote = (reply: string, message: string) => `${ABOUT}\n\n${reply.split("\n").map((line) => `> ${line}`).join("\n")}\n\n${message}`;

/** What the user wrote, without the quote {@link withQuote} put before it. */
export function withoutQuote(text: string): string {
  if (!text.startsWith(`${ABOUT}\n\n> `)) return text;
  const lines = text.slice(ABOUT.length + 2).split("\n");
  const end = lines.findIndex((line) => !line.startsWith("> "));
  return lines.slice(end + 1).join("\n");
}
