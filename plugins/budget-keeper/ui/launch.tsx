/** The sidebar row that opens Budget Keeper (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useRecord, useUsage } from "./api";
import { money, spendOf, stateOf, tokenCount } from "./rules";

export default function LaunchEntry() {
  const { shown, prices } = useRecord();
  const { usage } = useUsage(shown);
  return <Launch name="Budget Keeper" line={line()} />;

  function line(): string {
    if (shown === undefined || usage === undefined) return "See what your team costs";
    const { usd, tokens } = spendOf(usage.month, prices);
    const now = Date.now();
    const over = shown.budget !== null && usd !== null && usd > shown.budget ? `${money(usd - shown.budget)} over budget` : undefined;
    const ready = shown.tries.some((one) => stateOf(one, now) === "ready");
    if (ready) return over === undefined ? "A comparison is ready" : `${over}, comparison ready`;
    if (usd === null) return tokens === 0 ? "See what your team costs" : `${tokenCount(tokens)} tokens this month`;
    return over ?? `${money(usd)} this month`;
  }
}
