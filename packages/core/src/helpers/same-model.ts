/** An Anthropic id with its version as Anthropic writes it (`5-6`; the gateways write `5.6`). Other makers use one spelling. */
const spelled = (id: string): string => (/(^|:)anthropic[/:]/.test(id) ? id.replaceAll(".", "-") : id);

/** Whether two model strings name one model: equal, or an Anthropic model with its version spelled the other way. */
export const sameModel = (a: string, b: string): boolean => spelled(a) === spelled(b);
