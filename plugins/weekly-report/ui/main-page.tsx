/** The report in the main content area (`workstation.pages`). The address names the week. */
import { Reports } from "./reports";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage }: Links & { readonly item?: string }) {
  return (
    <div className="wk-page">
      <Reports week={item} onArtifact={(id) => openPage("artifacts", id)} />
    </div>
  );
}
