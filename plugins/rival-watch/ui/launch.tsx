/** The sidebar row that opens the watch (`teammates.sectionItems`): the newest news, marked while nobody has seen it. */
import { Launch } from "./shared/parts";
import { useRow } from "./api";
import "./rival-watch.css";

export default function LaunchEntry() {
  const row = useRow();
  const line = row === undefined || row.pages + (row.newest === null ? 0 : 1) === 0 ? "Track competitors' pages" : (row.newest ?? (row.pages === 1 ? "Checking 1 page" : `Checking ${row.pages} pages`));
  return (
    <span className="rw-row">
      <Launch name="Rival Watch" line={line} />
      {row !== undefined && row.fresh > 0 ? (
        <span className="rw-fresh">
          {row.fresh}
          <span className="rw-hidden"> new</span>
        </span>
      ) : null}
    </span>
  );
}
