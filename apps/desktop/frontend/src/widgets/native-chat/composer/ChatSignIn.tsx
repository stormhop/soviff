import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2, SlidersHorizontal } from "lucide-react";
import {
  isAntigravity,
  type Provider,
} from "../../../entities/provider/model/types";
import { useAccountLogin } from "../../../entities/provider/model/use-account-login";
import { useRouterStore } from "../../../shared/router/hash-router";
import { api } from "../../../shared/api/client";
import {
  invalidateProviderModels,
  queryClient,
  queryKeys,
  type AgentHealth,
} from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../../shared/ui/dropdown-menu";
import { AntigravitySignInInline } from "../../provider-accounts/AntigravitySignInFlow";

type Props = {
  threadId?: string;
  provider: Provider;
  methods?: AgentHealth["authMethods"];
  configure: () => void;
  report: (message: string) => void;
};

function accounts(kind: string) {
  useRouterStore
    .getState()
    .navigate({
      screen: "settings",
      settingsSection: "accounts",
      target: kind,
    });
}

function SignInStrip({
  provider,
  label,
  start,
  configure,
  busy,
  children,
}: {
  provider: Provider;
  label?: string;
  start?: () => void;
  configure: () => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="mx-2 mb-3 flex flex-wrap items-center gap-3 rounded-xl border bg-background px-3 py-2 text-sm"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted">
        <AgentIcon agent={provider.id} className="size-5" />
      </span>
      <span className="flex-1 font-medium">
        {msg(
          start
            ? "Sign in to {{agent}} to start chatting"
            : "Configure {{agent}} to start chatting",
          { agent: provider.name },
        )}
      </span>
      {start ? (
        <DropdownMenu modal={false}>
          <div className="flex shrink-0 items-stretch overflow-hidden rounded-md border border-muted-foreground/75 bg-background shadow-xs dark:border-muted-foreground/60 dark:bg-input/30">
            <Button
              size="sm"
              variant="menu-launch"
              className="focus-visible:ring-inset"
              disabled={busy}
              onClick={start}
            >
              {busy && <Loader2 className="animate-spin" />}
              {label || msg("Sign in")}
            </Button>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="menu-segment"
                className="focus-visible:ring-inset"
                aria-label={msg("Other ways to sign in")}
              >
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
          </div>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onSelect={configure}>
              <SlidersHorizontal
                className="size-3.5 text-muted-foreground"
                aria-hidden
              />
              {msg("Other ways to sign in…")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button size="sm" variant="outline" onClick={configure}>
          {msg("Configure")}
        </Button>
      )}
      {children}
    </div>
  );
}

function ManagedSignIn({ provider }: Props) {
  const login = useAccountLogin(provider.kind, provider.id);
  const error =
    login.error ||
    (login.flow?.phase === "failed"
      ? login.flow.error || "Sign-in failed. Try again."
      : login.flow?.phase === "expired"
        ? "Sign-in expired. Try again."
        : "");
  return (
    <SignInStrip
      provider={provider}
      busy={login.busy}
      start={provider.ready ? () => void login.startActive() : undefined}
      configure={() => accounts(provider.kind)}
    >
      {login.flow?.phase === "waiting" && (
        <Button size="xs" variant="ghost" onClick={() => void login.cancel()}>
          {msg("Cancel")}
        </Button>
      )}
      {error && (
        <span role="alert" className="basis-full text-xs text-destructive">
          {msg(error)}
        </span>
      )}
    </SignInStrip>
  );
}

function antigravityChatSignInError(error?: string) {
  if (error && (
    /keychain|keyring|Antigravity account file/i.test(error) ||
    error === msg("The macOS Antigravity Keychain entry is invalid") ||
    error === msg("The Antigravity login is too large for the macOS Keychain command")
  )) {
    return msg("Sign-in failed. Try again.");
  }
  return error;
}

function AntigravitySignIn({ provider, threadId }: Props) {
  const auth = useQuery({
    queryKey: ["antigravity-chat-auth"],
    queryFn: ({ signal }) =>
      api<{ config: { method: string } }>(
        "accounts/manage",
        { provider: "antigravity", action: "chat-auth-read" },
        signal,
      ),
  });
  const signIn = useAccountLogin("antigravity", provider.id);
  const error = antigravityChatSignInError(signIn.error);
  const method = auth.data?.config.method;
  const google = method === "oauth-personal" || method === "oauth-business";
  if (auth.isPending) return null;
  return (
    <SignInStrip
      provider={provider}
      label={msg("Sign in with Google")}
      busy={signIn.busy || signIn.flow?.phase === "waiting"}
      start={
        provider.ready && google ? () => void signIn.startActive(threadId) : undefined
      }
      configure={() => accounts("antigravity")}
    >
      {signIn.flow &&
      ["waiting", "failed", "expired"].includes(signIn.flow.phase) ? (
        <div className="basis-full">
          <AntigravitySignInInline
            flow={{ ...signIn.flow, error: antigravityChatSignInError(signIn.flow.error) }}
            code={signIn.code}
            setCode={signIn.setCode}
            busy={signIn.submitting}
            error={error}
            onSubmit={signIn.answer}
            onCancel={signIn.cancel}
            onOpenLink={(url) => void signIn.openLink(url)}
          />
        </div>
      ) : error ? (
        <p role="alert" className="basis-full text-xs text-destructive">
          {msg(error)}
        </p>
      ) : null}
    </SignInStrip>
  );
}

function ACPSignIn({ provider, methods = [], configure, report }: Props) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const method = methods[0];
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!terminal) return;
    const timer = window.setInterval(() => {
      void queryClient.refetchQueries(
        { queryKey: queryKeys.modelsByProvider(provider.id), type: "active" },
        { cancelRefetch: false },
      );
    }, 3000);
    return () => window.clearInterval(timer);
  }, [terminal, provider.id]);
  async function signIn() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      if (!method) {
        await api(
          "agent/sign-in",
          { agent: { providers: [provider] } },
          controller.signal,
        );
        setTerminal(true);
      } else {
        const result = await api<AgentHealth>(
          "agent/browser-sign-in",
          { provider: provider.id, authMethod: method.id },
          controller.signal,
        );
        if (result.terminalOpened) setTerminal(true);
        else if (!result.ok) report(result.detail);
      }
      invalidateProviderModels(provider.id);
      void queryClient.invalidateQueries({
        queryKey: ["agent-health", provider.id],
      });
    } catch (error) {
      if (!controller.signal.aborted) report(String(error));
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return (
    <SignInStrip
      provider={provider}
      label={method?.name}
      busy={busy}
      start={
        provider.ready && (method || provider.loginArgs?.length)
          ? signIn
          : undefined
      }
      configure={configure}
    />
  );
}

export function ChatSignIn(props: Props) {
  if (isAntigravity(props.provider)) return <AntigravitySignIn {...props} />;
  if (props.provider.kind === "codex" || props.provider.kind === "claude")
    return <ManagedSignIn {...props} />;
  return <ACPSignIn {...props} />;
}
