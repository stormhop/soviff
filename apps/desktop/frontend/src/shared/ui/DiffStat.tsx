export function DiffStat({
  added = 0,
  deleted = 0,
  label,
  hideZero = false,
}: {
  added?: number;
  deleted?: number;
  label?: string;
  hideZero?: boolean;
}) {
  if (hideZero && added <= 0 && deleted <= 0) return null;
  return (
    <span className="diff-stat num" aria-label={label}>
      {(!hideZero || added > 0) && <span className="add">+{added}</span>}
      {(!hideZero || (added > 0 && deleted > 0)) && " "}
      {(!hideZero || deleted > 0) && <span className="deletions">−{deleted}</span>}
    </span>
  );
}
