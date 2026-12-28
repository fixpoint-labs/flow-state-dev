/** The plugin's page: every contract in a table, or the one it was opened on. */
import { useAction } from "@flow-state-dev/react";
import { CONTRACTS, useApproved } from "./contracts";
import "./contracts.css";

export default function ContractsPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  const approved = useApproved();
  const approve = useAction({ flowKind: "contracts", action: "approve", result: true });
  const open = CONTRACTS.find((contract) => contract.id === item);
  if (open === undefined) {
    return (
      <table className="contracts-table">
        <thead>
          <tr>{["Contract", "Renews", "Notice", "Value", ""].map((head) => <th key={head}>{head}</th>)}</tr>
        </thead>
        <tbody>
          {CONTRACTS.map((contract) => (
            <tr key={contract.id}>
              <td><button type="button" onClick={() => openPage("contracts", contract.id)}>{contract.name}</button></td>
              <td>{contract.renews}</td>
              <td>{contract.notice}</td>
              <td>{contract.value}</td>
              <td>{approved.includes(contract.id) ? "Approved" : "To review"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <article className="contracts-one" data-contract={open.id}>
      <h2>{open.name}</h2>
      <blockquote>{open.clause}</blockquote>
      {approved.includes(open.id) ? <p>Approved</p> : <button type="button" onClick={() => void approve.execute({ id: open.id }, `contracts-${open.id}`)}>Approve</button>}
    </article>
  );
}
