import { copyText } from "../../../shared/lib/clipboard";
import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Switch } from "../../../shared/ui/switch";
import { Button } from "../../../shared/ui/button";
import { Progress } from "../../../shared/ui/progress";
import { Radio } from "../../../shared/ui/radio";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import { SettingsGroup } from "./SettingsGroup";
import { SkeletonRows } from "../../../shared/ui/skeleton";

type FileAccess = {
  attachments?: boolean;
  github?: boolean;
  gitlab?: boolean;
  jira?: boolean;
  terminalKey?: string;
  input?: boolean;
  files: boolean;
  edit: boolean;
  git: boolean;
  modes?: boolean;
};
type Device = FileAccess & {
  connected: boolean;
  id: string;
  project: string;
  name: string;
  permission: "read" | "control" | "requests" | "both";
  last: string;
  expires: string;
};

type Panel = {
  client?: string;
  terminals?: { key: string; title: string }[];
  origin: string;
  state:
    "off" | "local" | "starting" | "ready" | "lost" | "stopping" | "failed";
  retrying?: boolean;
  download?: boolean;
  progress?: number;
  failure?: string;
  managed: boolean;
  pairable?: boolean;
  projects: { id: string; name: string }[];
  invite:
    | (Device & {
        image?: string;
        link?: string;
        code?: string;
        approved: boolean;
      })
    | null;
  devices: Device[];
};

async function request(
  action: string,
  id?: string,
  signal?: AbortSignal,
  access?: FileAccess,
): Promise<Panel | null> {
  const response = await fetch("/api/remote/panel", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Soviff-Desktop": "1" },
    body: JSON.stringify({ action, id, ...access }),
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error();
  return response.json();
}

function permissions(mode: Device["permission"]) {
  switch (mode) {
    case "control":
      return msg("Control agents");
    case "requests":
      return msg("Decide permission requests");
    case "both":
      return msg("Agent control and permission requests");
    default:
      return msg("Read only");
  }
}

type Grants = {
  control: boolean;
  requests: boolean;
  files: boolean;
  edit: boolean;
  git: boolean;
  modes: boolean;
  attachments: boolean;
  github: boolean;
  gitlab: boolean;
  jira: boolean;
  terminal: string;
  input: boolean;
};

const viewOnly: Grants = {
  control: false,
  requests: false,
  files: true,
  edit: false,
  git: false,
  modes: false,
  attachments: false,
  github: false,
  gitlab: false,
  jira: false,
  terminal: "none",
  input: false,
};
const agentWork: Grants = {
  ...viewOnly,
  control: true,
  requests: true,
  attachments: true,
  github: true,
  gitlab: true,
  jira: true,
};

function Spinner({ size = 14 }: { size?: number }) {
  return (
    <LoaderCircle
      aria-hidden
      size={size}
      className="shrink-0 animate-spin motion-reduce:animate-none"
    />
  );
}

function GrantRow({
  name,
  checked,
  disabled,
  change,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-8 items-center justify-between gap-3">
      {name}
      <Switch
        aria-label={name}
        checked={checked}
        disabled={disabled}
        onCheckedChange={change}
      />
    </label>
  );
}

function DeviceGrants({
  application,
  terminals,
  busy,
  approve,
  deny,
}: {
  busy: boolean;
  application: boolean;
  terminals: Panel["terminals"];
  approve: (action: string, access: FileAccess) => void;
  deny: () => void;
}) {
  const shell = application ? "@terminals" : terminals?.[0]?.key || "none";
  const levels = [
    {
      id: "view",
      name: msg("View only"),
      detail: msg("Chats, agent status, files and changes."),
      value: viewOnly,
    },
    {
      id: "agents",
      name: msg("Work with agents"),
      detail: msg(
        "Also send messages, choose a model, stop agents and answer permission requests.",
      ),
      value: agentWork,
    },
    {
      id: "full",
      name: msg("Full access"),
      detail: msg(
        "Also choose approval modes, edit files, commit, push and use terminals.",
      ),
      value: {
        ...agentWork,
        edit: true,
        git: true,
        modes: true,
        terminal: shell,
        input: shell !== "none",
      },
    },
  ];
  const [grants, setGrants] = useState<Grants>(agentWork);
  const [custom, setCustom] = useState(false);
  const change = (patch: Partial<Grants>) => {
    const next = { ...grants, ...patch };
    if (!next.files) next.edit = next.git = false;
    if (!next.control) next.attachments = false;
    if (!next.control || !next.requests) next.modes = false;
    if (next.terminal === "none") next.input = false;
    setGrants(next);
  };
  const mode = grants.control
    ? grants.requests
      ? "both"
      : "control"
    : grants.requests
      ? "requests"
      : "read";
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label={msg("Access")} className="grid gap-2">
        {levels.map((level) => (
          <label
            key={level.id}
            className="flex cursor-pointer items-start gap-3 rounded-md border border-border px-3 py-2.5 has-[:checked]:border-primary"
          >
            <Radio
              name="remote-access"
              value={level.id}
              aria-label={level.name}
              className="mt-0.5"
              disabled={busy}
              checked={JSON.stringify(level.value) === JSON.stringify(grants)}
              onChange={() => setGrants(level.value)}
            />
            <span className="min-w-0">
              <span className="block font-medium">{level.name}</span>
              <span className="block text-xs text-muted-foreground">
                {level.detail}
              </span>
            </span>
          </label>
        ))}
      </div>
      <Button
        variant="outline"
        size="sm"
        aria-expanded={custom}
        onClick={() => setCustom(!custom)}
      >
        {msg("Customize access")}
      </Button>
      {custom && (
        <div className="space-y-1 rounded-md border border-border px-3 py-2">
          <GrantRow
            name={permissions("control")}
            checked={grants.control}
            disabled={busy}
            change={(control) => change({ control })}
          />
          <GrantRow
            name={permissions("requests")}
            checked={grants.requests}
            disabled={busy}
            change={(requests) => change({ requests })}
          />
          <GrantRow
            name={msg("Choose approval modes")}
            checked={grants.modes}
            disabled={busy || mode !== "both"}
            change={(modes) => change({ modes })}
          />
          <GrantRow
            name={msg("Files, diffs and comments")}
            checked={grants.files}
            disabled={busy}
            change={(files) => change({ files })}
          />
          <GrantRow
            name={msg("Edit files")}
            checked={grants.edit}
            disabled={busy || !grants.files}
            change={(edit) => change({ edit })}
          />
          <GrantRow
            name={msg("Stage, commit and push")}
            checked={grants.git}
            disabled={busy || !grants.files}
            change={(git) => change({ git })}
          />
          <GrantRow
            name={msg("Send attachments")}
            checked={grants.attachments}
            disabled={busy || !grants.control}
            change={(attachments) => change({ attachments })}
          />
          {(["github", "gitlab", "jira"] as const).map((key) => (
            <GrantRow
              key={key}
              name={{ github: "GitHub", gitlab: "GitLab", jira: "Jira" }[key]}
              checked={grants[key]}
              disabled={busy}
              change={(value) => change({ [key]: value })}
            />
          ))}
          {(application || !!terminals?.length) && (
            <>
              <label className="flex min-h-8 items-center justify-between gap-3">
                {msg("Share terminal")}
                <Select
                  value={grants.terminal}
                  disabled={busy}
                  onValueChange={(terminal) =>
                    change({ terminal, input: false })
                  }
                >
                  <SelectTrigger
                    aria-label={msg("Share terminal")}
                    size="sm"
                    className="w-64"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{msg("None")}</SelectItem>
                    {application && (
                      <SelectItem value="@terminals">
                        {msg("All current and future terminals")}
                      </SelectItem>
                    )}
                    {terminals?.map((t, i) => (
                      <SelectItem key={t.key} value={t.key}>
                        {i + 1} · {t.title || msg("Terminal")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <GrantRow
                name={msg("Allow terminal input")}
                checked={grants.input}
                disabled={busy || grants.terminal === "none"}
                change={(input) => change({ input })}
              />
            </>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {grants.input
          ? msg(
              "Terminal output may contain secrets. Input grants shell access to this computer.",
            )
          : mode !== "read"
            ? msg(
                "The agent can run commands with your computer permissions, including outside this project. Only grant access to a trusted device.",
              )
            : msg("This device cannot send commands.")}
      </p>
      <div className="flex gap-2">
        <Button
          disabled={busy}
          onClick={() =>
            approve(mode === "read" ? "approve" : "approve-" + mode, {
              attachments: grants.attachments,
              github: grants.github,
              gitlab: grants.gitlab,
              jira: grants.jira,
              terminalKey: grants.terminal === "none" ? "" : grants.terminal,
              input: grants.input,
              files: grants.files,
              edit: grants.edit,
              git: grants.git,
              modes: grants.modes,
            })
          }
        >
          {msg("Approve")}
        </Button>
        <Button variant="outline" disabled={busy} onClick={deny}>
          {msg("Deny")}
        </Button>
      </div>
    </div>
  );
}

export function RemotePairing() {
  const [copied, setCopied] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [selection, select] = useState("@app");
  const [pending, setPending] = useState("");
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const busy = pending !== "";

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const next = await request("status", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setPanel(next);
        setOffline(false);
        if (!next) return;
        if (next.state === "starting" || next.state === "lost")
          setFailed(false);
        timer = window.setTimeout(
          refresh,
          next.invite || next.state === "starting" || next.state === "lost"
            ? 1000
            : 5000,
        );
      } catch {
        if (!controller.signal.aborted) {
          setPanel((previous) =>
            previous ? { ...previous, invite: null } : null,
          );
          setOffline(true);
          timer = window.setTimeout(refresh, 5000);
        }
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [busy]);

  async function act(action: string, id = "", access?: FileAccess) {
    setPending(action);
    setFailed(false);
    try {
      setPanel(await request(action, id, undefined, access));
    } catch {
      setFailed(true);
    } finally {
      setPending("");
    }
  }

  if (!panel)
    return failed || offline ? (
      <p role="alert" className="text-sm text-destructive">
        {msg("Remote request unavailable")}
      </p>
    ) : (
      <SkeletonRows rows={4} />
    );
  const { projects, invite, devices } = panel;
  const name = (id: string) =>
    id === "@app"
      ? msg("Entire app")
      : projects.find((p) => p.id === id)?.name || id;
  const selected = projects.some((p) => p.id === selection) ? selection : "";
  const stopped =
    panel.state === "off" || (panel.state === "failed" && !panel.retrying);
  const site =
    panel.client && panel.client !== panel.origin
      ? new URL(panel.client).host
      : "";
  const ready = !!panel.pairable;
  const waiting = ["starting", "lost", "stopping"].includes(panel.state);
  const status = {
    off: panel.download
      ? msg(
          "Remote access is off. The first start downloads a connector of about 10 MB.",
        )
      : msg("Remote access is off"),
    starting:
      panel.progress === undefined
        ? msg("Starting the tunnel and verifying the address…")
        : msg("Downloading the connector… {{percent}}%", {
            percent: panel.progress,
          }),
    local: msg("Local listener only. Stop it to start a Cloudflare tunnel."),
    stopping: msg("Stopping remote access…"),
    lost: msg("Connection lost. Checking the tunnel again…"),
    ready: invite?.code
      ? msg("Waiting for confirmation")
      : devices.some((d) => d.connected)
        ? msg("Device connected")
        : msg("Ready to pair"),
    failed:
      panel.failure === "missing"
        ? msg(
            "The connector is missing in this development build. Run make connector.",
          )
        : panel.failure === "limited"
          ? msg("Cloudflare is limiting new addresses. Try again later.")
          : panel.failure === "download"
            ? msg(
                "Could not download the connector. Check your internet connection and try again.",
              )
            : panel.failure === "signature"
              ? msg(
                  "The downloaded connector failed the signature check and was deleted.",
                )
              : panel.failure === "timeout"
                ? msg(
                    "The tunnel did not respond. Check your internet connection and try again.",
                  )
                : panel.failure === "listener"
                  ? msg("Could not start the local listener.")
                  : msg(
                      "The tunnel stopped unexpectedly. Check your internet connection and try again.",
                    ),
  }[panel.state];
  return (
    <SettingsGroup
      id="cloudflare-tunnel"
      title={msg("Cloudflare tunnel")}
      description={
        waiting
          ? undefined
          : panel.retrying
          ? status + " " + msg("Soviff will try again automatically.")
          : status
      }
      action={
        stopped ? (
          <Button disabled={busy} onClick={() => act("start")}>
            {pending === "start" && <Spinner />}
            {msg("Start Cloudflare tunnel")}
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={busy || panel.state === "stopping"}
            onClick={() => act("stop")}
          >
            {pending === "stop" && <Spinner />}
            {msg("Stop remote access")}
          </Button>
        )
      }
    >
      <div className="space-y-3 py-3 text-ui">
        {waiting && (
          <div role="status" className="flex items-start gap-3">
            <span className="mt-0.5 text-primary">
              <Spinner size={18} />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium">{status}</p>
              {panel.state === "starting" && panel.progress !== undefined && (
                <Progress
                  aria-label={msg("Download progress")}
                  value={panel.progress}
                  className="h-1.5 max-w-sm"
                />
              )}
              {panel.state !== "stopping" && !ready && (
                <p className="text-xs text-muted-foreground">
                  {msg(
                    "You can show a QR code as soon as the tunnel is ready. This usually takes less than a minute.",
                  )}
                </p>
              )}
            </div>
          </div>
        )}
        {ready && !site && (
          <p className="break-all font-mono text-xs">{panel.origin}</p>
        )}
        <p className="text-xs text-muted-foreground">
          {site
            ? msg(
                "Messages are encrypted between the phone and this computer. Keep it awake and Soviff running.",
              )
            : msg(
                "Encrypted traffic. A proxy serving the client can replace its code. Keep the computer awake.",
              )}{" "}
          {msg(
            "A device stays connected until you revoke it or it is unused for 30 days.",
          )}
        </p>
        {ready && site && (
          <p>
            {msg("Phone app")} · {site}
          </p>
        )}
        {ready &&
          projects.length > 0 &&
          (!invite ? (
            <div className="flex flex-wrap items-center gap-2">
              {projects.some((p) => p.id === "@app") && (
                <Button
                  aria-pressed={selected === "@app"}
                  variant={selected === "@app" ? "default" : "outline"}
                  onClick={() => select("@app")}
                  disabled={busy}
                >
                  {msg("Entire app")}
                </Button>
              )}
              <Select
                value={selected === "@app" ? "" : selected}
                onValueChange={select}
                disabled={busy || !projects.some((p) => p.id !== "@app")}
              >
                <SelectTrigger
                  size="sm"
                  className="max-w-64"
                  aria-label={msg("Project")}
                >
                  <SelectValue placeholder={msg("Choose a project")} />
                </SelectTrigger>
                <SelectContent>
                  {projects
                    .filter((p) => p.id !== "@app")
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name || p.id}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <Button
                disabled={busy || !selected}
                onClick={() => act("issue", selected)}
              >
                {pending === "issue" && <Spinner />}
                {msg("Show QR code")}
              </Button>
              {selected === "@app" && (
                <p className="basis-full text-xs text-muted-foreground">
                  {msg(
                    "Includes all current and future projects, tasks and chats without a project. You choose the permissions after scanning.",
                  )}
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              {invite.image && (
                <img
                  width={186}
                  height={186}
                  src={invite.image}
                  alt={msg("Pairing QR code")}
                />
              )}
              <div className="min-w-0 flex-1 basis-80 space-y-2">
                <strong className="break-all">{name(invite.project)}</strong>
                {invite.project === "@app" && (
                  <p className="max-w-sm text-xs text-muted-foreground">
                    {msg(
                      "These permissions apply across Soviff, including future projects.",
                    )}
                  </p>
                )}
                {invite.code && (
                  <div className="font-mono text-lg">
                    {invite.name} · {invite.code}
                  </div>
                )}
                <p>
                  {invite.approved
                    ? msg("Waiting for the device…")
                    : invite.code
                      ? msg("Approve only if both codes match.")
                      : msg(
                          "Scan with your phone camera. On iPhone, add Soviff to the Home Screen and scan the same code again there.",
                        )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {msg("Expires in {{seconds}} s", {
                    seconds: Math.max(
                      0,
                      Math.ceil(
                        (Date.parse(invite.expires) - Date.now()) / 1000,
                      ),
                    ),
                  })}
                </p>
                {invite.code && !invite.approved && (
                  <DeviceGrants
                    application={invite.project === "@app"}
                    terminals={panel.terminals}
                    key={invite.id}
                    busy={busy}
                    approve={(action, access) => act(action, invite.id, access)}
                    deny={() => void act("deny", invite.id)}
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  {!(invite.code && !invite.approved) && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => act("deny", invite.id)}
                    >
                      {msg("Cancel")}
                    </Button>
                  )}
                  {invite.link && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await copyText(invite.link!);
                          setCopied(invite.id);
                        } catch {
                          setFailed(true);
                        }
                      }}
                    >
                      {copied === invite.id
                        ? msg("Copied")
                        : msg("Copy pairing link")}
                    </Button>
                  )}
                  {invite.image && (
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => act("issue", invite.project)}
                    >
                      {msg("New QR code")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        {devices.map((d) => (
          <div
            key={d.id}
            className="flex items-center justify-between gap-2 border-t border-border pt-3"
          >
            <div className="min-w-0 break-all">
              <strong>
                {d.name} · {name(d.project)} ·{" "}
                {d.connected ? msg("Connected") : msg("Disconnected")}
              </strong>
              <p className="text-xs text-muted-foreground">
                {[
                  d.permission === "read" && d.files
                    ? msg("Read chats")
                    : permissions(d.permission),
                  d.github && "GitHub",
                  d.gitlab && "GitLab",
                  d.jira && "Jira",
                  d.attachments && msg("Send attachments"),
                  d.terminalKey && msg("Terminal"),
                  d.input && msg("Allow terminal input"),
                  d.modes && msg("Choose approval modes"),
                  d.files && msg("Files, diffs and comments"),
                  d.edit && msg("Edit files"),
                  d.git && msg("Stage, commit and push"),
                ]
                  .filter(Boolean)
                  .join(" · ")}{" "}
                ·{" "}
                {msg("Last active {{time}}", {
                  time: new Date(d.last).toLocaleString(),
                })}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => act("revoke", d.id)}
            >
              {msg("Revoke access")}
            </Button>
          </div>
        ))}
        {(failed || offline) && (
          <p role="alert" className="text-destructive">
            {offline
              ? msg("Remote request unavailable")
              : msg("Could not complete the action. Try again.")}
          </p>
        )}
      </div>
    </SettingsGroup>
  );
}
