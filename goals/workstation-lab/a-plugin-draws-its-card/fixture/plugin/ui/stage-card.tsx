/** A stage card: the stage and its title, drawn from the data item the `showStage` tool wrote. */
export default function StageCard({ item }: { item: { value: { title: string; stage: string } } }) {
  return (
    <article data-stage-card={item.value.stage} style={{ border: "1px solid var(--line)", borderRadius: "var(--radius-md)", padding: "12px 14px", background: "var(--card)" }}>
      <p style={{ margin: 0, fontSize: 11, textTransform: "uppercase", color: "var(--ink3)" }}>{item.value.stage}</p>
      <h3 style={{ margin: "4px 0 0", color: "var(--ink)" }}>{item.value.title}</h3>
    </article>
  );
}
