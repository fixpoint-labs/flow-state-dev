/** The page in the main area: the user's tables, or the one in the address. */
import { Screen } from "@flow-state-dev/workstation/plugin-ui";
import { TableView } from "./table-view";
import { Tables } from "./tables";

const PAGE = "document-table";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  return item === undefined ? (
    <Screen accent="teal" className="dt-root dt-page-list">
      <Tables onOpen={(table) => openPage(PAGE, table)} />
    </Screen>
  ) : (
    <TableView key={item} id={item} onClose={() => openPage(PAGE)} />
  );
}
