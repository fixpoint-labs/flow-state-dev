/** The plugin's page, on the quote it was opened on. */
export default function QuotePage({ item }: { item?: string }) {
  return (
    <h2 data-quote={item} style={{ padding: "20px 24px" }}>
      {item === undefined ? "Pick a quote" : `Quote ${item} in full`}
    </h2>
  );
}
