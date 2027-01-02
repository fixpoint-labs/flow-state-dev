/** The list beside the page (`workstation.sidebars`): every song, newest first, with a mark on takes that weren't played yet. */
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useList } from "./api";
import { newest, standing } from "./words";
import "./music-studio.css";

export default function MainList({ page, openPage }: { page?: { key: string; item?: string } } & Pick<WorkstationLinks, "openPage">) {
  const { value, failed, refresh } = useList();
  const open = page?.key === "music-studio" ? page.item : undefined;
  return (
    <Screen accent="teal" className="ms-root ms-side">
      <div>
        <Button onClick={() => openPage("music-studio", "new")}>New song</Button>
      </div>
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your songs didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : value.songs.length === 0 ? (
        <p className="ms-soft">No songs yet.</p>
      ) : (
        <ul aria-label="Songs">
          {newest(value.songs).map((line) => (
            <li key={line.id}>
              <button type="button" title={line.title} aria-current={open === line.id ? "page" : undefined} onClick={() => openPage("music-studio", line.id)}>
                <strong>{line.title}</strong>
                <span className="ms-soft">{standing(line)}</span>
                {line.unheard > 0 && !line.sample ? <span className="ms-new-mark">New take</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
