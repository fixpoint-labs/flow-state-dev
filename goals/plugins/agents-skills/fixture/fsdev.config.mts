/** The fixture host for `fsdev run`, over the working root `SKILLS_ROOT`. */
import { buildHost } from "./host.mts";

export default await buildHost(process.env.SKILLS_ROOT!);
