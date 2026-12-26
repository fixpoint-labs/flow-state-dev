/** Says that a text is too long while it is typed or pasted, instead of cutting it without a word. */
export const tooLong = (text: string, most: number): boolean => text.trim().length > most;

export function TooLong({ text, most }: { text: string; most: number }) {
  const over = text.trim().length - most;
  return over <= 0 ? null : (
    <p role="alert" className="eb-over">
      Too long by {over} {over === 1 ? "character" : "characters"}.
    </p>
  );
}
