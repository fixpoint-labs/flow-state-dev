/** The plugin's sidebar: one row per contract, each opening the page on it, the open one marked. */
import { CONTRACTS, useApproved } from "./contracts";
import "./contracts.css";

type Sidebar = { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void };

export default function ContractsSidebar({ page, openPage }: Sidebar) {
  const approved = useApproved();
  return CONTRACTS.map((contract) => (
    <button key={contract.id} type="button" className="contracts-row" aria-current={page?.key === "contracts" && page.item === contract.id ? "page" : undefined} onClick={() => openPage("contracts", contract.id)}>
      <span>{contract.name}</span>
      <small>{approved.includes(contract.id) ? "Approved" : "To review"}</small>
    </button>
  ));
}
