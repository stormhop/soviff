import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { api } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../shared/ui/dialog";

type SignIn = {
  id: string;
  accountId: string;
  phase: "waiting" | "signed-in" | "failed" | "expired" | "cancelled";
  url?: string;
  answered?: boolean;
};

export function AccountSignIn({
  provider,
  providerName,
  account,
  close,
  changed,
}: {
  provider: string;
  providerName: string;
  account?: { id: string; name: string };
  close: () => void;
  changed: (accountId: string, signedIn: boolean) => void;
}) {
  const [name, setName] = useState(account?.name || "");
  const [accountId, setAccountId] = useState(account?.id);
  const [flow, setFlow] = useState<SignIn>();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [answering, setAnswering] = useState(false);
  const active = useRef(true);
  const current = useRef("");
  const changeRef = useRef(changed);
  changeRef.current = changed;
  const status = useQuery({
    queryKey: ["account-sign-in", provider, flow?.id],
    enabled: flow?.phase === "waiting",
    queryFn: ({ signal }) =>
      api<SignIn>(
        "accounts/manage",
        { provider, action: "sign-in-status", id: flow?.id },
        signal,
      ),
    refetchInterval: (query) =>
      query.state.data?.phase === "waiting" || !query.state.data ? 600 : false,
    refetchIntervalInBackground: true,
    retry: false,
    gcTime: 0,
  });
  const state = status.data ?? flow;
  const waiting = state?.phase === "waiting";
  const signedIn = state?.phase === "signed-in";
  const add = accountId === undefined;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (current.current) {
        void api(
          "accounts/manage",
          { provider, action: "sign-in-cancel", id: current.current },
          undefined,
          true,
        ).catch(() => {});
      }
    };
  }, [provider]);
  useEffect(() => {
    if (signedIn && state) changeRef.current(state.accountId, true);
  }, [signedIn, state?.accountId]);

  async function start() {
    setError("");
    setCode("");
    setPending(true);
    try {
      const next = await api<SignIn>("accounts/manage", {
        provider,
        action: add ? "add-and-sign-in" : "sign-in",
        ...(add ? { name: name.trim() } : { id: accountId }),
      });
      if (!active.current) {
        await api("accounts/manage", {
          provider,
          action: "sign-in-cancel",
          id: next.id,
        });
        return;
      }
      current.current = next.phase === "waiting" ? next.id : "";
      setFlow(next);
      setAccountId(next.accountId);
      changeRef.current(next.accountId, false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function submitCode() {
    setError("");
    setAnswering(true);
    try {
      await api("accounts/manage", {
        provider,
        action: "sign-in-answer",
        id: flow?.id,
        text: code,
      });
      setCode("");
      await status.refetch();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAnswering(false);
    }
  }

  const needsCode =
    waiting && state?.url && !state.answered && provider !== "codex";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogContent size="form">
        <DialogTitle>
          {add ? msg("Add {{v0}} account", { v0: providerName }) : msg("Sign in to {{v0}}", { v0: providerName })}
        </DialogTitle>
        <DialogDescription>
          {add
            ? msg("Choose a name for this account, then sign in with the provider.")
            : msg("Account: {{v0}}", { v0: name })}
        </DialogDescription>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (needsCode && code.trim()) void submitCode();
            else if (!waiting && !signedIn && !pending && name.trim())
              void start();
          }}
        >
          {add && (
            <Input
              autoFocus
              aria-label={msg("Account name")}
              placeholder={msg("Account name")}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
          {waiting && (
            <div className="space-y-3">
              <div
                role="status"
                className="flex items-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 shrink-0 animate-spin" />
                {state?.answered
                  ? msg("Verifying sign-in…")
                  : msg("Complete sign-in in your browser.")}
              </div>
              {state?.url && (
                <Button asChild size="sm" variant="outline">
                  <a
                    href={state.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => {
                      event.preventDefault();
                      void api("terminal/open-link", { text: state.url }).catch(
                        (e: Error) => setError(e.message),
                      );
                    }}
                  >{msg("Open sign-in page ")}<ExternalLink />
                  </a>
                </Button>
              )}
              {needsCode && (
                <Input
                  aria-label={msg("Sign-in code")}
                  placeholder={
                    provider === "antigravity"
                      ? msg("Code or callback URL")
                      : msg("Sign-in code, if requested")
                  }
                  autoComplete="off"
                  spellCheck={false}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              )}
            </div>
          )}
          {signedIn && (
            <p role="status" className="text-sm">{msg("Sign-in complete.")}</p>
          )}
          {(error ||
            status.error ||
            state?.phase === "failed" ||
            state?.phase === "expired") && (
            <p role="alert" className="text-sm text-destructive">
              {error ||
                status.error?.message ||
                (state?.phase === "expired"
                  ? "Sign-in expired. Try again."
                  : msg("Could not complete sign-in. Try again."))}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant={signedIn ? "default" : "outline"}
              disabled={pending}
              onClick={close}
            >
              {signedIn ? msg("Done") : msg("Cancel")}
            </Button>
            {!waiting && !signedIn && (
              <Button type="submit" disabled={pending || !name.trim()}>
                {pending && <Loader2 className="animate-spin" />}
                {flow ? msg("Try again") : msg("Continue to sign in")}
              </Button>
            )}
            {needsCode && (
              <Button type="submit" disabled={!code.trim() || answering}>{msg("Submit code")}</Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
