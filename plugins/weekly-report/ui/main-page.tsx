/** The report in the main content area (`teammates.pages`). The address names the week. */
import { Reports } from "./reports";

export default function MainPage({ item }: { readonly item?: string }) {
  return (
    <div className="wk-page">
      <Reports week={item} />
    </div>
  );
}
