/** A quote in the conversation: its number, and a button that opens it. */
type CardProps = { item: { value: { id: string } }; openPage: (key: string, item?: string) => void };

export default function QuoteCard({ item, openPage }: CardProps) {
  const { id } = item.value;
  return (
    <article data-quote-card={id} style={{ display: "flex", gap: 12, alignItems: "center", border: "1px solid var(--line)", borderRadius: "var(--radius-md)", padding: "10px 14px", background: "var(--card)", color: "var(--ink)" }}>
      <strong>Quote {id}</strong>
      <button type="button" style={{ marginLeft: "auto", color: "var(--blue)" }} onClick={() => openPage("quotes", id)}>
        Open quote {id}
      </button>
    </article>
  );
}
