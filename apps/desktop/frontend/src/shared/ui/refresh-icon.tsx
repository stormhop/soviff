import { useRef, useState } from "react";
import { RefreshCw, type LucideProps } from "lucide-react";
import { cn } from "@/lib/utils";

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
