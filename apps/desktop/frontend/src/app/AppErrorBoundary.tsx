import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { useQuery, QueryClientProvider } from "@tanstack/react-query";
import type { AppInfo } from "../features/app-update/update-store";
import { api } from "../shared/api/client";
import { queryClient } from "../shared/api/query-client";
import { msg } from "../shared/i18n/use-translate";
import { copyText } from "../shared/lib/clipboard";
import { describeError, logError, problemReportUrl } from "../shared/lib/problem-report";
import { Button } from "../shared/ui/button";

function openHome() {
  window.location.hash = "#/welcome";
  window.location.reload();
}

function ErrorScreen({ details }: { details: string }) {
  const [copied, setCopied] = useState("");
  const info = useQuery({ queryKey: ["app-info"], queryFn: () => api<AppInfo>("app/info"), staleTime: Infinity });
  const copy = async () => {
    try {
      await copyText([info.data && "Soviff " + info.data.version, details].filter(Boolean).join("\n"));
      setCopied(msg("Error copied"));
    } catch (error) {
      setCopied(String(error));
    }
  };
  return (
    <main className="app-error flex h-screen flex-col items-center justify-center gap-4 bg-background p-8 text-foreground">
      <div role="alert" className="max-w-md text-center">
        <h1 className="text-lg font-semibold">{msg("Soviff ran into a problem")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {msg("Your chats are saved. Reload the window to continue. If the problem comes back, open Home.")}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" onClick={() => window.location.reload()}>{msg("Reload")}</Button>
        <Button size="sm" variant="outline" onClick={openHome}>{msg("Open Home")}</Button>
      </div>
      <pre tabIndex={0} aria-label={msg("Error details")} className="max-h-48 w-full max-w-xl overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap text-muted-foreground select-text">{details}</pre>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="ghost" onClick={() => void copy()}>{msg("Copy error")}</Button>
        <Button variant="ghost" asChild>
          <a href={problemReportUrl(info.data)} target="_blank" rel="noreferrer">{msg("Report a problem")}</a>
        </Button>
      </div>
      <p role="status" className="min-h-4 text-xs text-muted-foreground">{copied}</p>
    </main>
  );
}

export class AppErrorBoundary extends Component<{ children: ReactNode }, { details: string }> {
  state = { details: "" };
  static getDerivedStateFromError(error: unknown) {
    return { details: describeError(error) };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    logError(describeError(error) + (info.componentStack ?? ""));
  }
  render() {
    return this.state.details ? (
      <QueryClientProvider client={queryClient}><ErrorScreen details={this.state.details} /></QueryClientProvider>
    ) : this.props.children;
  }
}
