import { useRef, useState, type ComponentProps } from "react";
import { RefreshCw, type LucideProps } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export function useRefresh(action: () => unknown, pending = false) {
  const running = useRef(false);
  const [active, setActive] = useState(false);

  async function refresh() {
    if (running.current || pending) return;
    running.current = true;
    setActive(true);
    const visible = new Promise<void>((resolve) =>
      window.setTimeout(resolve, 500),
    );
    try {
      await action();
    } finally {
      await visible;
      running.current = false;
      setActive(false);
    }
  }

  return { refresh, refreshing: active || pending };
}

export function RefreshIcon({
  busy,
  className,
  ...props
}: LucideProps & { busy: boolean }) {
  return (
    <RefreshCw
      aria-hidden
      className={cn(
        className,
        busy && "animate-spin motion-reduce:animate-none",
      )}
      {...props}
    />
  );
}

export function RefreshButton({
  onRefresh,
  pending,
  disabled,
  children,
  ...props
}: Pick<
  ComponentProps<typeof Button>,
  "aria-label" | "variant" | "size" | "className" | "disabled" | "children"
> & {
  onRefresh: () => unknown;
  pending?: boolean;
}) {
  const { refresh, refreshing } = useRefresh(onRefresh, pending);
  return (
    <Button
      {...props}
      type="button"
      aria-busy={refreshing}
      disabled={disabled || refreshing}
      onClick={() => void refresh()}
    >
      <RefreshIcon
        busy={refreshing}
        className={children ? "size-3.5" : undefined}
      />
      {children}
    </Button>
  );
}
