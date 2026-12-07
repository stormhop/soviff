import { msg } from "../../shared/i18n/use-translate";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { Input } from "../../shared/ui/input";

export type AntigravitySignInState = {
  id: string;
  accountId: string;
  phase: "idle" | "waiting" | "signed-in" | "failed" | "expired" | "cancelled";
  url?: string;
  answered?: boolean;
  error?: string;
};

export function AntigravitySignInInline({
  flow,
  code,
  setCode,
  busy,
  error,
  onSubmit,
  onCancel,
  onOpenLink,
}: {
  flow?: AntigravitySignInState;
  code: string;
  setCode: (value: string) => void;
  busy: boolean;
  error?: string;
  onSubmit: () => void;
  onCancel: () => void;
  onOpenLink?: (url: string) => void;
}) {
  if (
    !flow ||
    flow.phase === "idle" ||
    flow.phase === "signed-in" ||
    flow.phase === "cancelled"
  )
    return null;
  if (flow.phase === "failed" || flow.phase === "expired")
    return (
      <p role="alert" className="text-sm text-destructive">
        {msg(
          error ||
            flow.error ||
            (flow.phase === "expired"
              ? "Sign-in expired. Try again."
              : "Sign-in failed. Try again."),
        )}
      </p>
    );
  return (
    <div
      className="space-y-3 rounded-lg border border-border bg-background/35 p-3"
      data-antigravity-sign-in-flow=""
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          {flow.answered
            ? msg("Verifying sign-in…")
            : flow.url
              ? msg("Complete sign-in in your browser.")
              : msg("Starting sign-in…")}
        </p>
        {flow.url && (
          <Button asChild size="sm" variant="outline">
            <a
              href={flow.url}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                if (!onOpenLink) return;
                event.preventDefault();
                onOpenLink(flow.url!);
              }}
            >
              <ExternalLink />
              {msg("Open Google sign-in")}
            </a>
          </Button>
        )}
      </div>
      {flow.url && (
        <p className="break-all text-xs text-muted-foreground">{flow.url}</p>
      )}
      {flow.url && !flow.answered && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <Input
            aria-label={msg("Google sign-in code or callback URL")}
            placeholder={msg("Paste sign-in code or callback URL")}
            value={code}
            disabled={busy}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button size="sm" type="submit" disabled={busy || !code.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {msg("Continue")}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {msg("Cancel sign-in")}
        </Button>
      </div>
    </div>
  );
}
