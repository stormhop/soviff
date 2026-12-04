export function UsageMeter({
  value,
  usedPercent,
  label,
  className = "h-[5px] w-[30px]",
}: {
  value: number;
  usedPercent?: number;
  label?: string;
  className?: string;
}) {
  let fill = "bg-muted-foreground/40";
  if (usedPercent !== undefined) {
    fill =
      usedPercent >= 90
        ? "bg-red-500"
        : usedPercent >= 80
          ? "bg-yellow-600 dark:bg-yellow-500"
          : "bg-emerald-600 dark:bg-emerald-500";
  }
  return (
    <span
      className={
        "flex shrink-0 overflow-hidden rounded-full bg-muted dark:bg-[#2a2b3b] " +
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
        style={{ width: value + "%" }}
      />
    </span>
  );
}
