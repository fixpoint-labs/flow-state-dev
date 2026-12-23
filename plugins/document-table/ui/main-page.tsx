/** The page in the main area: the user's tables, or the one in the address. */
import type { MainScreenLinks } from "./shared/main-screen";
import { TableView } from "./table-view";
import { Tables } from "./tables";

const PAGE = "document-table";

export default function MainPage({ item, openPage }: Required<Pick<MainScreenLinks, "openPage">> & { item?: string }) {
  return item === undefined ? (
    <div className="dt-root dt-page-list">
      <Tables onOpen={(table) => openPage(PAGE, table)} />
    </div>
  ) : (
    <TableView key={item} page id={item} onClose={() => openPage(PAGE)} />
  );
}
