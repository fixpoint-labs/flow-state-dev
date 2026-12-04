/**
 * The logical id of a block instance id, for framework packages. Kept off the
 * package root: adopters key by `logicalBlockIdOf`.
 */
import { parseBlockInstanceId } from "../block-instance-id";

/**
 * The logical id an instance id belongs to, `${requestId}:${path}`: the
 * instance id without its attempt. `undefined` when the id is absent or
 * doesn't parse.
 */
export function logicalIdOfInstance(blockInstanceId: string | undefined): string | undefined {
  const parsed = blockInstanceId === undefined ? undefined : parseBlockInstanceId(blockInstanceId);
  return parsed === undefined ? undefined : `${parsed.requestId}:${parsed.path}`;
}
