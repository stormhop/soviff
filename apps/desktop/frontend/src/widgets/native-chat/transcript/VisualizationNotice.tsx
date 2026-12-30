import { ChartNoAxesColumn, Loader2 } from "lucide-react";

export function VisualizationNotice({ text, loading }: { text: string; loading?: boolean }) {
  return (
    <span role="status" className="my-3 flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
      {loading ? <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" /> : <ChartNoAxesColumn className="size-4 shrink-0" />}
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}
