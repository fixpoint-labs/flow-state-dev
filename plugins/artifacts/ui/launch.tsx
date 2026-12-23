/** The sidebar row that opens Artifacts (`teammates.sectionItems`). */
import { useList } from "./api";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const { artifacts } = useList();
  const kept = artifacts?.filter((one) => !one.sample).length ?? 0;
  return <Launch name="Artifacts" line={artifacts?.some((one) => one.sample) ? "Showing a sample" : kept === 0 ? "Nothing kept yet" : `${kept} kept`} />;
}
