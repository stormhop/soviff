export function latestActiveTurnId(turns: readonly { id: string; status: string }[]) {
  return turns.filter((turn) => turn.status !== "reverted").at(-1)?.id;
}
