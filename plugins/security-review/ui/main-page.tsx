/** Security Review's page in the main area (`teammates.pages`). What is open is in the address. */
import { SecurityReview } from "./register";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage, ...links }: Links & { item?: string; openPage: (key: string, item?: string) => void }) {
  return (
    <div className="sr-root sr-main">
      <SecurityReview links={links} place={{ item, onItem: (next) => openPage("security-review", next) }} onWindow={undefined} />
    </div>
  );
}
