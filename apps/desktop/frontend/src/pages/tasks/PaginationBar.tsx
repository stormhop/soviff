import { ChevronLeft, ChevronRight } from "lucide-react";
import { msg, t } from "../../shared/i18n/use-translate";

export function PaginationBar({
  page,
  hasNext,
  disabled = false,
  onPageChange,
}: {
  page: number;
  hasNext: boolean;
  disabled?: boolean;
  onPageChange: (page: number) => void;
}) {
  if (page <= 1 && !hasNext) return null;
  const btnClass =
    "inline-flex w-24 items-center justify-center gap-0.5 rounded-md px-2 py-1 text-sm text-muted-foreground transition hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-40";
  return (
    <nav
      aria-label={msg("Pagination")}
      className="flex items-center justify-center gap-1 border-t border-border/50 px-4 py-3"
    >
      <button
        type="button"
        disabled={disabled || page <= 1}
        onClick={() => onPageChange(page - 1)}
        aria-label={msg("Previous page")}
        className={btnClass}
      >
        <ChevronLeft className="size-4" />
        {t("tasks.pagination.previous", "Previous")}
      </button>
      <span
        aria-current="page"
        aria-label={msg("Page ") + page}
        className="inline-flex size-8 items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground"
      >
        {page}
      </span>
      <button
        type="button"
        disabled={disabled || !hasNext}
        onClick={() => onPageChange(page + 1)}
        aria-label={msg("Next page")}
        className={btnClass}
      >
        {t("tasks.pagination.next", "Next")}
        <ChevronRight className="size-4" />
      </button>
    </nav>
  );
}
