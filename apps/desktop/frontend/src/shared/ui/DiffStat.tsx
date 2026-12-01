export function DiffStat({
  added = 0,
  deleted = 0,
  label,
}: {
  added?: number;
  deleted?: number;
  label?: string;
}) {
  return (
    <span className="diff-stat num" aria-label={label}>
      <span className="add">+{added}</span> <span className="deletions">−{deleted}</span>
    </span>
  );
}

export function fileStatus(status: string) {
  return status === "?" ? "A" : status.charAt(0).toUpperCase();
}
