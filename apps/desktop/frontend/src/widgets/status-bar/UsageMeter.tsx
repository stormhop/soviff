export function UsageMeter({
  value,
  usedPercent,
  label,
  pace,
  className = "h-[5px] w-[30px]",
}: {
  value: number;
  usedPercent?: number;
  label?: string;
  pace?: number;
  className?: string;
}) {
  let fill = "bg-muted-foreground/40";
  if (usedPercent !== undefined) {
    fill =
      usedPercent >= 90
        ? "bg-destructive"
        : usedPercent >= 80
          ? "bg-status-warning"
          : "bg-status-success";
  }
  return (
    <span
      className={
        "relative flex shrink-0 rounded-full bg-foreground/10 " +
        className
      }
      {...(label
        ? {
            role: "meter",
            "aria-label": label,
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": value,
          }
        : { "aria-hidden": true })}
    >
      <span
        className={
          "h-full rounded-full transition-[width] duration-300 " + fill
        }
        style={{ width: Math.max(0, Math.min(100, value)) + "%" }}
      />
      {pace !== undefined && <span className="quota-pace" style={{left: pace+"%"}} />}
    </span>
  );
}
