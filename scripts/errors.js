// Turns a failed transaction into the name of the contract's own error.

/**
 * Returns the custom error that a contract refused with, for example
 * { name: "NotOwner", args: ["0x..."] }. Anything else is a real bug, so it is thrown again.
 */
export function contractError(contract, error) {
  const parsed = contract.interface.parseError(error?.data ?? "0x");
  if (parsed === null) throw error;
  return { name: parsed.name, args: [...parsed.args] };
}
