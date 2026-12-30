/** The report in the main content area (`workstation.pages`). The address names the week. */
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { Reports } from "./reports";

export default function MainPage({ item, openPage }: WorkstationLinks & { readonly item?: string }) {
  return (
    <div className="wk-page">
      <Reports week={item} onArtifact={(id) => openPage("artifacts", id)} />
    </div>
  );
}
