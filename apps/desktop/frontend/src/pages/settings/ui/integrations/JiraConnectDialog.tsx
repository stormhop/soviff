import { osPlatform } from "../../../../app/platform";
import { useId, useState } from "react";
import { LoaderCircle, Lock } from "lucide-react";
import { msg } from "../../../../shared/i18n/use-translate";
import { api } from "../../../../shared/api/client";
import { Button } from "../../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../../shared/ui/dialog";
import { Input } from "../../../../shared/ui/input";
import { ToggleGroup, ToggleGroupItem } from "../../../../shared/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { JiraActionResult } from "./types";

type JiraConnectDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected?: () => void;
  overlayClassName?: string;
  contentClassName?: string;
};

type ConnectState = "idle" | "connecting" | "error";
type JiraInstanceType = "cloud" | "server";
type ServerAuthMethod = "pat" | "basic";

export function JiraConnectDialog({
  open,
  onOpenChange,
  onConnected,
  overlayClassName,
  contentClassName,
}: JiraConnectDialogProps) {
  const siteUrlId = useId();
  const emailId = useId();
  const tokenId = useId();
  const errorId = useId();

  const [instanceType, setInstanceType] = useState<JiraInstanceType>("cloud");
  const [serverAuthMethod, setServerAuthMethod] =
    useState<ServerAuthMethod>("pat");
  const [siteUrl, setSiteUrl] = useState("");
  const [email, setEmail] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [connectState, setConnectState] = useState<ConnectState>("idle");
  const [connectError, setConnectError] = useState<string | null>(null);

  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setInstanceType("cloud");
      setServerAuthMethod("pat");
      setSiteUrl("");
      setEmail("");
      setApiToken("");
      setConnectState("idle");
      setConnectError(null);
    }
  }

  const isServer = instanceType === "server";
  const isServerBasic = isServer && serverAuthMethod === "basic";
  const needsIdentity = !isServer || isServerBasic;
  const requiresIdentity = isServerBasic;
  const canSubmit =
    Boolean(siteUrl.trim()) &&
    (!requiresIdentity || Boolean(email.trim())) &&
    Boolean(apiToken.trim()) &&
    connectState !== "connecting";

  const clearErrorOnEdit = () => {
    if (connectState === "error") {
      setConnectState("idle");
      setConnectError(null);
    }
  };

  const clearCredentialsOnModeSwitch = () => {
    setEmail("");
    setApiToken("");
    clearErrorOnEdit();
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (connectState !== "connecting") {
      onOpenChange(nextOpen);
    }
  };

  const isDraftDirty = () =>
    siteUrl !== "" || email !== "" || apiToken !== "";

  const handleConnect = async () => {
    const trimmedSite = siteUrl.trim();
    const trimmedEmail = email.trim();
    const trimmedToken = apiToken.trim();
    if (
      !trimmedSite ||
      (requiresIdentity && !trimmedEmail) ||
      !trimmedToken ||
      connectState === "connecting"
    ) {
      return;
    }
    setConnectState("connecting");
    setConnectError(null);
    try {
      const result = await api<JiraActionResult>("integrations/jira/connect", {
        account: {
          site: trimmedSite,
          email: needsIdentity ? trimmedEmail : "",
          token: trimmedToken,
          authType: instanceType,
        },
      });
      if (result.ok) {
        setSiteUrl("");
        setEmail("");
        setApiToken("");
        setInstanceType("cloud");
        setServerAuthMethod("pat");
        setConnectState("idle");
        onOpenChange(false);
        onConnected?.();
        return;
      }
      setConnectState("error");
      setConnectError(result.error || msg("Connection failed"));
    } catch (error) {
      setConnectState("error");
      setConnectError(
        error instanceof Error ? error.message : msg("Connection failed"),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        overlayClassName={cn("duration-150 ease-out", overlayClassName)}
        className={cn("sm:max-w-md duration-150 ease-out", contentClassName)}
        busy={connectState === "connecting"}
        onPointerDownOutside={(event) => {
          if (isDraftDirty()) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (isDraftDirty()) event.preventDefault();
        }}
      >
        <DialogHeader className="gap-3">
          <DialogTitle className="leading-tight">
            {msg("Connect Jira site")}
          </DialogTitle>
          <DialogDescription>
            {!isServer
              ? msg(
                  "Use a Jira Cloud site URL and API token to browse issues. Scoped tokens can omit the email.",
                )
              : isServerBasic
                ? msg(
                    "Use a self-hosted Jira base URL, username, and password to browse issues.",
                  )
                : msg(
                    "Use a self-hosted Jira base URL and a personal access token to browse issues.",
                  )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void handleConnect();
          }}
        >
          <div className="flex flex-col gap-3">
            <ToggleGroup
              type="single"
              variant="outline"
              value={instanceType}
              disabled={connectState === "connecting"}
              onValueChange={(value) => {
                if (!value || connectState === "connecting") return;
                setInstanceType(value as JiraInstanceType);
                clearCredentialsOnModeSwitch();
              }}
              aria-label={msg("Jira instance type")}
            >
              <ToggleGroupItem value="cloud" className="h-8 px-3 text-xs">
                {msg("Atlassian Cloud")}
              </ToggleGroupItem>
              <ToggleGroupItem value="server" className="h-8 px-3 text-xs">
                {msg("Self-hosted")}
              </ToggleGroupItem>
            </ToggleGroup>
            {isServer ? (
              <ToggleGroup
                type="single"
                variant="outline"
                value={serverAuthMethod}
                disabled={connectState === "connecting"}
                onValueChange={(value) => {
                  if (!value || connectState === "connecting") return;
                  setServerAuthMethod(value as ServerAuthMethod);
                  clearCredentialsOnModeSwitch();
                }}
                aria-label={msg("Jira authentication method")}
              >
                <ToggleGroupItem value="pat" className="h-8 px-3 text-xs">
                  {msg("Personal access token")}
                </ToggleGroupItem>
                <ToggleGroupItem value="basic" className="h-8 px-3 text-xs">
                  {msg("Username & password")}
                </ToggleGroupItem>
              </ToggleGroup>
            ) : null}
            <div className="space-y-2">
              <label htmlFor={siteUrlId} className="block text-xs font-medium">
                {isServer ? msg("Jira site URL") : msg("Jira Cloud site URL")}
              </label>
              <Input
                id={siteUrlId}
                autoFocus
                placeholder={
                  isServer
                    ? "https://jira.example.com"
                    : "https://example.atlassian.net"
                }
                value={siteUrl}
                onChange={(event) => {
                  setSiteUrl(event.target.value);
                  clearErrorOnEdit();
                }}
                disabled={connectState === "connecting"}
              />
            </div>
            {needsIdentity ? (
              <div className="space-y-2">
                <label htmlFor={emailId} className="block text-xs font-medium">
                  {isServerBasic
                    ? msg("Username")
                    : msg("Atlassian email (optional for scoped tokens)")}
                </label>
                <Input
                  id={emailId}
                  type={isServerBasic ? "text" : "email"}
                  placeholder={
                    isServerBasic ? msg("username") : "you@example.com"
                  }
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    clearErrorOnEdit();
                  }}
                  disabled={connectState === "connecting"}
                />
              </div>
            ) : null}
            <div className="space-y-2">
              <label htmlFor={tokenId} className="block text-xs font-medium">
                {isServerBasic
                  ? msg("Password")
                  : isServer
                    ? msg("Personal access token")
                    : msg("API token")}
              </label>
              <Input
                id={tokenId}
                type="password"
                autoComplete="off"
                placeholder={
                  isServerBasic
                    ? msg("Jira account password")
                    : isServer
                      ? msg("Jira personal access token")
                      : msg("Atlassian API token")
                }
                value={apiToken}
                onChange={(event) => {
                  setApiToken(event.target.value);
                  clearErrorOnEdit();
                }}
                disabled={connectState === "connecting"}
                aria-describedby={
                  connectState === "error" ? errorId : undefined
                }
              />
            </div>
            {connectState === "error" && connectError ? (
              <p id={errorId} role="alert" className="text-xs text-destructive">
                {connectError}
              </p>
            ) : null}
            {isServer ? (
              <p className="text-xs text-muted-foreground">
                {isServerBasic
                  ? msg(
                      "Use your Jira Server or Data Center account username and password.",
                    )
                  : msg(
                      "Create a personal access token in your Jira profile under Personal Access Tokens.",
                    )}
              </p>
            ) : (
              <div className="space-y-2 text-xs text-muted-foreground">
                <p>
                  {msg("Create a token in")}{" "}
                  <a
                    href="https://id.atlassian.com/manage-profile/security/api-tokens"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    {msg("Atlassian account settings")}
                  </a>
                  .
                </p>
                <p>
                  {msg(
                    "Scoped tokens need read:jira-work, write:jira-work, and read:jira-user. Leave email empty to use Bearer authentication.",
                  )}
                </p>
              </div>
            )}
            <p className="flex items-center gap-1.5 text-2xs text-muted-foreground/70">
              <Lock className="size-3 shrink-0" />
              {msg(osPlatform === "win" ? "Credentials are protected locally by Windows." : "Credentials are stored locally in macOS Keychain.")}
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={connectState === "connecting"}
            >
              {msg("Cancel")}
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {connectState === "connecting" ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" />
                  {msg("Verifying…")}
                </>
              ) : (
                msg("Connect")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
