/**
 * JSON-value validation for a dispatched payload, which crosses a process
 * boundary and a durable store. A `JSON.parse(JSON.stringify(v))` check is not
 * enough: it throws only on a `BigInt` and a cycle, and silently changes a
 * `Date`, a `Map`, a class instance, `undefined` and the rest.
 */

/** What a JSON round-trip preserves exactly. */
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/**
 * A plain object: one whose prototype is `Object.prototype`. A class instance would
 * arrive without its methods.
 */
function isPlainObject(value: object): boolean {
  return Object.getPrototypeOf(value) === Object.prototype;
}

/** Human-readable path into the value, for the refusal message. */
function joinPath(path: readonly string[]): string {
  return path.length === 0 ? "<root>" : path.join("");
}

function describe(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value === "function") return "a function";
  if (typeof value === "symbol") return "a symbol";
  if (typeof value === "bigint") return "a BigInt";
  if (typeof value === "number") return Number.isNaN(value) ? "NaN" : `${value}`;
  if (value instanceof Date) return "a Date (it would arrive as a string)";
  if (value instanceof Map) return "a Map (it would arrive as {})";
  if (value instanceof Set) return "a Set (it would arrive as {})";
  const name = value?.constructor?.name;
  return name !== undefined && name !== "Object"
    ? `a ${name} instance (it would arrive as a plain object, without its methods)`
    : "a non-JSON value";
}

/**
 * Throw unless a JSON round-trip would preserve `value` exactly, property
 * attributes included. Never changes `value`.
 *
 * @param options.label Prefix for the thrown message, naming the caller's context.
 * @throws {Error} naming the path and what was found there.
 */
export function assertJsonSafe(
  value: unknown,
  options: { label: string }
): asserts value is JsonValue {
  // Objects on the current path, not every object seen: a value shared by two
  // branches round-trips as two copies, while one that contains itself never ends.
  const onPath = new Set<object>();

  // One mutable path: copying it at each node would be quadratic in depth.
  const path: string[] = [];

  const walk = (node: unknown): void => {
    if (node === null) return;

    const type = typeof node;
    if (type === "boolean" || type === "string") return;
    if (type === "number") {
      if (!Number.isFinite(node as number)) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)} is ${describe(node)}, which ` +
            `serializes to null.`
        );
      }
      // `Object.is` can tell `-0` from the `0` that arrives.
      if (Object.is(node, -0)) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)} is -0, which serializes to 0. ` +
            `Use 0 if the sign does not matter.`
        );
      }
      return;
    }

    if (type !== "object") {
      throw new Error(
        `${options.label} is not JSON-safe: ${joinPath(path)} is ${describe(node)}.`
      );
    }

    const obj = node as object;
    // `Object.entries` and `JSON.stringify` both skip symbol keys.
    const symbols = Object.getOwnPropertySymbols(obj);
    if (symbols.length > 0) {
      throw new Error(
        `${options.label} is not JSON-safe: ${joinPath(path)} has symbol-keyed ` +
          `${symbols.length === 1 ? "property" : "properties"} ` +
          `(${symbols.map((s) => s.toString()).join(", ")}), which are dropped entirely.`
      );
    }

    // `Object.entries` below skips a non-enumerable property, as `JSON.stringify`
    // does, and reads an accessor that `JSON.stringify` then reads again, perhaps
    // getting another value. A non-writable or non-configurable property would
    // arrive as an ordinary one. Arrays are checked too, but for `length`, which
    // is non-enumerable and non-configurable by specification.
    const descriptors = Object.getOwnPropertyDescriptors(obj);
    for (const key of Object.keys(descriptors)) {
      if (key === "length" && Array.isArray(node)) continue;
      const descriptor = descriptors[key]!;
      if (descriptor.get !== undefined || descriptor.set !== undefined) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)}.${key} is an accessor property. ` +
            `Serialization reads it a second time, so the value that crosses need not be the one ` +
            `checked here. Assign a plain value instead.`
        );
      }
      if (!descriptor.enumerable) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)}.${key} is a non-enumerable ` +
            `property, which is dropped entirely. Make it enumerable, or omit it.`
        );
      }
      if (descriptor.writable === false) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)}.${key} is a non-writable ` +
            `property, and arrives writable. The value crosses and the guarantee does not, with ` +
            `nothing on either side saying so. Send it as an ordinary property, and re-freeze on ` +
            `the far side if the worker needs it read-only.`
        );
      }
      if (!descriptor.configurable) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)}.${key} is a non-configurable ` +
            `property, and arrives configurable — redefinable and deletable where the one that ` +
            `was sent was neither. Send it as an ordinary property.`
        );
      }
    }

    // A null-prototype object would arrive with `Object.prototype`. Checked
    // before the array branch so a null-prototype array is caught too.
    if (Object.getPrototypeOf(obj) === null) {
      throw new Error(
        `${options.label} is not JSON-safe: ${joinPath(path)} has a null prototype, and arrives ` +
          `with Object.prototype instead — so \`hasOwnProperty\`, \`toString\` and every other ` +
          `inherited member differ on the other side. Spread it into a plain object ` +
          `({ ...value }) before sending.`
      );
    }

    if (onPath.has(obj)) {
      throw new Error(
        `${options.label} is not JSON-safe: ${joinPath(path)} contains itself, so it cannot be ` +
          `serialized.`
      );
    }
    onPath.add(obj);

    if (Array.isArray(node)) {
      // Indexed, because `forEach` skips holes.
      for (let index = 0; index < node.length; index += 1) {
        path.push(`[${index}]`);
        if (!Object.prototype.hasOwnProperty.call(node, index)) {
          throw new Error(
            `${options.label} is not JSON-safe: ${joinPath(path)} is a hole in a sparse array, ` +
              `which serializes to null. Fill it, or use a shorter array.`
          );
        }
        walk(node[index]);
        path.pop();
      }
      // Enumerable string keys beyond the indices, which the loop above never
      // reads. The descriptor pass already refused non-enumerable ones.
      const extras = Object.keys(node).filter(
        (key) => !/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= node.length
      );
      if (extras.length > 0) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)} is an array carrying ` +
            `non-index ${extras.length === 1 ? "property" : "properties"} ` +
            `(${extras.join(", ")}), which are dropped entirely. Use an object instead.`
        );
      }
      onPath.delete(obj);
      return;
    }

    if (!isPlainObject(obj)) {
      throw new Error(
        `${options.label} is not JSON-safe: ${joinPath(path)} is ${describe(node)}.`
      );
    }

    for (const [key, entry] of Object.entries(obj)) {
      path.push(`.${key}`);
      if (entry === undefined) {
        throw new Error(
          `${options.label} is not JSON-safe: ${joinPath(path)} is undefined, ` +
            `so the key would be dropped entirely. Omit it, or use null.`
        );
      }
      walk(entry);
      path.pop();
    }
    onPath.delete(obj);
  };

  walk(value);
}
