export function formatActivityDuration(startedAt: string, endedAt?: string) {
  const started = Date.parse(startedAt);
  const ended = Date.parse(endedAt || startedAt);
  const seconds = Number.isFinite(started) && Number.isFinite(ended)
    ? Math.max(0, Math.round((ended - started) / 1000))
    : 0;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes} min ${remainder} s` : `${remainder} s`;
}

export function summarizeActivity(startedAt: string, endedAt: string | undefined, commandCount: number) {
  const commands = Math.max(0, Math.floor(commandCount));
  return `Worked for ${formatActivityDuration(startedAt, endedAt)}, ${commands} ${commands === 1 ? "command" : "commands"}`;
}
