/** What stands where the work will be while it is read for the first time: cards and lines in their own shape and place. */
const Bar = ({ of, thick = 12 }: { of: number; thick?: number }) => <i style={{ width: `${of}%`, height: thick }} />;

const Card = ({ title }: { title: number }) => (
  <div className="of-card">
    <Bar of={title} thick={16} />
    <span className="of-shape-who">
      <i />
      <Bar of={24} />
    </span>
    <Bar of={96} />
    <Bar of={72} />
    <span className="of-shape-who">
      <b />
      <b />
    </span>
  </div>
);
const Row = ({ title }: { title: number }) => (
  <div className="of-shape-row">
    <Bar of={title} />
    <Bar of={88} thick={10} />
  </div>
);

/** One section of the list. Only the drawing: `label` says it is loading, once on the page. */
export function Shapes({ of, most = 2, label }: { of: "cards" | "rows"; most?: number; label?: string }) {
  return (
    <div className="of-shapes" {...(label === undefined ? { "aria-hidden": true } : { role: "status", "aria-label": label })}>
      <Bar of={of === "cards" ? 18 : 40} thick={14} />
      {of === "cards" ? [58, 44].slice(0, most).map((title) => <Card key={title} title={title} />) : <div className="of-shape-rows">{[62, 48, 70, 54].map((title) => <Row key={title} title={title} />)}</div>}
    </div>
  );
}

/** The whole page, before anything of it is known: what will be there, where it will be. */
export const PageShapes = ({ view }: { view: "work" | "history" | "floor" }) => (
  <div className="of-office of-sketch" data-view={view} role="status" aria-label="Loading your work">
    <div className="of-main" aria-hidden>
      <div className="of-top">
        <Bar of={30} thick={24} />
        <b className="of-shape-views" />
      </div>
      {view === "history" ? null : (
        <div className="of-request">
          <Bar of={52} thick={14} />
          <b />
          <b />
        </div>
      )}
      {view === "floor" ? (
        <b className="of-shape-floor" />
      ) : (
        <div className="of-work">
          <div className="of-column">
            <Shapes of={view === "history" ? "rows" : "cards"} />
          </div>
          <div className="of-column">
            <Shapes of="rows" />
          </div>
        </div>
      )}
    </div>
  </div>
);
