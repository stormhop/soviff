import { useEffect, useState } from "react";
import {
  ChevronDown,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useAccountLogin } from "../../../entities/provider/model/use-account-login";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";

let lastAutomaticCopy = "";

type Login = ReturnType<typeof useAccountLogin>;

export function AccountLoginButton({
  add,
  copyMenu,
  busy,
  pending,
  start,
}: {
  add?: boolean;
  copyMenu: boolean;
  busy: boolean;
  pending?: boolean;
  start: (copy?: boolean) => void;
}) {
  return (
    <div className="inline-flex items-stretch">
      <Button
        variant={add ? "outline" : "ghost-muted"}
        size={add ? "xs" : "icon-xs"}
        title={add ? undefined : msg("Sign in again")}
        aria-label={add ? undefined : msg("Sign in again")}
        className={copyMenu ? "rounded-r-none" : undefined}
        disabled={busy}
        onClick={() => start()}
      >
        {pending ? (
          <Loader2 className="animate-spin" />
        ) : add ? (
          <Plus />
        ) : (
          <RefreshCw />
        )}
        {add && msg("Add account")}
      </Button>
      {copyMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-xs"
              variant={add ? "outline" : "ghost-muted"}
              className="rounded-l-none border-l-0"
              disabled={busy}
              aria-label={msg("Sign-in options")}
            >
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => start(true)}>
              <Copy />
              {msg("Copy sign-in link instead")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function AccountLoginNotice({
  provider,
  login,
}: {
  provider: string;
  login: Login;
}) {
  const { flow } = login;
  const [message, setMessage] = useState("");
  const [didCopy, setDidCopy] = useState(false);
  const waiting = flow?.phase === "waiting";
  const link = waiting ? flow.url : undefined;

  async function copy(link: string) {
    try {
      await copyText(link);
      setDidCopy(true);
      setMessage(
        provider === "claude"
          ? msg(
              "Sign-in link copied. Open it in a private window to sign in with a different account.",
            )
          : "",
      );
    } catch {
      setMessage(msg("Copy the sign-in link below."));
    }
  }

  useEffect(() => {
    setMessage("");
    setDidCopy(false);
  }, [flow?.id]);
  useEffect(() => {
    if (!flow?.copyLink || !link || lastAutomaticCopy === flow.id) return;
    lastAutomaticCopy = flow.id;
    void copy(link);
  }, [flow, link]);

  const error =
    login.error ||
    (flow?.phase === "failed"
      ? msg(flow.error || "Sign-in failed. Try again.")
      : flow?.phase === "expired"
        ? msg("Sign-in expired. Try again.")
        : "");
  return (
    <>
      {error && (
        <p role="alert" className="pb-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {link && (provider === "codex" || flow?.copyLink) && (
        <div
          role="status"
          className="mb-3 space-y-2 rounded-md border border-border px-3 py-2 text-xs"
        >
          <p className="text-muted-foreground">
            {message ||
              msg(
                provider === "codex"
                  ? "Codex opened this link in your browser. Copy it to finish signing in in a private window or another browser profile."
                  : "Sign-in link",
              )}
          </p>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 select-all truncate rounded bg-muted px-1.5 py-1 font-mono text-[11px]">
              {link}
            </span>
            <Button variant="outline" size="xs" onClick={() => void copy(link)}>
              <Copy />
              {didCopy ? msg("Copied") : msg("Copy link")}
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() =>
                void api("terminal/open-link", { text: link }).catch((e) =>
                  setMessage(e.message),
                )
              }
            >
              <ExternalLink />
              {msg("Open")}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
