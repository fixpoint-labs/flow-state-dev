/** The desk's main content: the contracts, or the one it was opened on, with its own conversation beside. */
import type { ComponentType } from "react";
import { CONTRACTS } from "./contracts";
import "./desk.css";

type DeskProps = { workerId: string; item?: string; Conversation: ComponentType; openTeammate: (workerId: string, at?: { tab: string; item?: string }) => void };

export default function Desk({ workerId, item, Conversation, openTeammate }: DeskProps) {
  const open = CONTRACTS.find((contract) => contract.id === item);
  return (
    <div className="desk">
      <div className="desk-work">
        {open === undefined ? (
          <table>
            <thead>
              <tr>{["Contract", "Notice"].map((head) => <th key={head}>{head}</th>)}</tr>
            </thead>
            <tbody>
              {CONTRACTS.map((contract) => (
                <tr key={contract.id}>
                  <td><button type="button" onClick={() => openTeammate(workerId, { tab: "contracts", item: contract.id })}>{contract.name}</button></td>
                  <td>{contract.notice}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <article data-contract={open.id}>
            <h2>{open.name}</h2>
            <blockquote>{open.clause}</blockquote>
          </article>
        )}
      </div>
      <div className="desk-talk"><Conversation /></div>
    </div>
  );
}
