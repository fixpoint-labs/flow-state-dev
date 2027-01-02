/** The list beside the page (`workstation.sidebars`): every brainstorm that isn't archived, newest first, with a mark on new ideas and on what waits for the user. */
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useAsking, useList } from "./api";
import { newest, standing } from "./words";
import "./ux-studio.css";

export default function MainList({ page, openPage }: { page?: { key: string; item?: string } } & Pick<WorkstationLinks, "openPage">) {
  const { value, failed, refresh } = useList();
  const asking = useAsking();
  // An open idea is `<brainstorm>.<idea>`.
  const open = page?.key === "ux-studio" ? page.item?.split(".")[0] : undefined;
  const lines = value && newest(value.brainstorms);
  const archived = value && newest(value.brainstorms, true).length;
  return (
    <Screen accent="iris" className="ux-root ux-side">
      <div>
        <Button onClick={() => openPage("ux-studio", "new")}>New brainstorm</Button>
      </div>
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your brainstorms didn't load." : "This may be out of date."}</Problem>}
      {lines === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : lines.length === 0 ? (
        <p className="ux-soft">{archived ? "All of them are archived." : "No brainstorms yet."}</p>
      ) : (
        <ul aria-label="Brainstorms">
          {lines.map((line) => (
            <li key={line.id}>
              <button type="button" title={line.title} aria-current={open === line.id ? "page" : undefined} onClick={() => openPage("ux-studio", line.id)}>
                <strong>{line.title}</strong>
                <span className="ux-soft">{standing(line)}</span>
                {asking.has(line.id) ? <span className="ux-new-mark">Needs you</span> : line.unseen ? <span className="ux-new-mark">New ideas</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {archived ? (
        <div>
          <button type="button" className="ux-link" aria-current={open === "archived" ? "page" : undefined} onClick={() => openPage("ux-studio", "archived")}>
            Archived ({archived})
          </button>
        </div>
      ) : null}
    </Screen>
  );
}
