/** The page in the main area: the user's tables, or the one in the address. */
import { TableView } from "./table-view";
import { Tables } from "./tables";

const PAGE = "document-table";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  return item === undefined ? (
    <div className="dt-root dt-page-list">
      <Tables onOpen={(table) => openPage(PAGE, table)} />
    </div>
  ) : (
    <TableView key={item} id={item} onClose={() => openPage(PAGE)} />
  );
}
