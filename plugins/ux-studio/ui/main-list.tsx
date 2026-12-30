/** The list beside the page (`workstation.sidebars`): every brainstorm, newest first, with a mark on new ideas. */
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useList } from "./api";
import { newest, standing } from "./words";
import "./ux-studio.css";

export default function MainList({ page, openPage }: { page?: { key: string; item?: string } } & Pick<WorkstationLinks, "openPage">) {
  const { value, failed, refresh } = useList();
  // An open idea is `<brainstorm>.<idea>`.
  const open = page?.key === "ux-studio" ? page.item?.split(".")[0] : undefined;
  return (
    <Screen accent="iris" className="ux-root ux-side">
      <div>
        <Button onClick={() => openPage("ux-studio", "new")}>New brainstorm</Button>
      </div>
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your brainstorms didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : value.brainstorms.length === 0 ? (
        <p className="ux-soft">No brainstorms yet.</p>
      ) : (
        <ul aria-label="Brainstorms">
          {newest(value.brainstorms).map((line) => (
            <li key={line.id}>
              <button type="button" title={line.title} aria-current={open === line.id ? "page" : undefined} onClick={() => openPage("ux-studio", line.id)}>
                <strong>{line.title}</strong>
                <span className="ux-soft">{standing(line)}</span>
                {line.unseen ? <span className="ux-new-mark">New ideas</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
