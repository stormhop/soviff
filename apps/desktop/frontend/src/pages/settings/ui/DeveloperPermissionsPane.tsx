import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Accessibility,
  Bluetooth,
  Camera,
  HardDrive,
  Mic,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Usb,
  Wifi,
  Workflow,
} from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { api } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { SettingsGroup } from "./SettingsGroup";
import { rowId } from "./settings-navigation";

type PermissionState =
  | "granted"
  | "denied"
  | "not-determined"
  | "restricted"
  | "unsupported"
  | "ready"
  | "unknown";

type PermissionStatus = {
  id: string;
  status: PermissionState;
  openedSystemSettings?: boolean;
};

type PermissionItem = {
  id: string;
  label: string;
  description: string;
  actionLabel: string;
  icon: ReactNode;
};

const permissionItems: PermissionItem[] = [
  {
    id: "microphone",
    label: "Microphone",
    description:
      "Voice input, transcription, audio recording, sox, ffmpeg, and Whisper CLIs.",
    actionLabel: "Request",
    icon: <Mic className="size-4" />,
  },
  {
    id: "camera",
    label: "Camera",
    description: "Webcam capture and camera-driven local test apps.",
    actionLabel: "Request",
    icon: <Camera className="size-4" />,
  },
  {
    id: "screen",
    label: "Screen recording",
    description: "Screenshot, visual automation, and UI inspection tools.",
    actionLabel: "Open settings",
    icon: <Monitor className="size-4" />,
  },
  {
    id: "accessibility",
    label: "Accessibility",
    description: "Keystroke injection, window control, and UI automation tools.",
    actionLabel: "Request",
    icon: <Accessibility className="size-4" />,
  },
  {
    id: "full-disk-access",
    label: "Full Disk Access",
    description:
      "macOS names Hunklo when the agents it runs read other apps' data, because Hunklo is the responsible process for terminal commands. Grant this to Hunklo to reduce those prompts. Then quit and reopen Hunklo.",
    actionLabel: "Open settings",
    icon: <HardDrive className="size-4" />,
  },
  {
    id: "automation",
    label: "Automation",
    description: "Apple Events for scripts that control other local apps.",
    actionLabel: "Trigger prompt",
    icon: <Workflow className="size-4" />,
  },
  {
    id: "local-network",
    label: "Local network",
    description:
      "Allows terminals and development tools to connect to services on your local network. macOS does not report this permission's current status to Hunklo.",
    actionLabel: "Request access",
    icon: <Wifi className="size-4" />,
  },
  {
    id: "usb",
    label: "USB devices",
    description: "Hardware debugging and device tools that talk to USB devices.",
    actionLabel: "Open settings",
    icon: <Usb className="size-4" />,
  },
  {
    id: "bluetooth",
    label: "Bluetooth",
    description: "Bluetooth device tools and local hardware experiments.",
    actionLabel: "Open settings",
    icon: <Bluetooth className="size-4" />,
  },
];

function statusLabel(id: string, status?: PermissionState) {
  switch (status) {
    case "granted":
      return msg("Granted");
    case "denied":
      return msg("Denied");
    case "not-determined":
      return msg("Not requested");
    case "restricted":
      return msg("Restricted");
    case "unsupported":
      return msg("macOS only");
    case "ready":
      return msg("Entitled");
    default:
      return id === "local-network"
        ? msg("Managed by macOS")
        : msg("Check manually");
  }
}

function statusBadgeClass(status?: PermissionState) {
  if (status === "granted" || status === "ready") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "denied" || status === "restricted") {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }
  return "border-border bg-muted text-muted-foreground";
}

export function DeveloperPermissionsPane() {
  const [statuses, setStatuses] = useState<PermissionStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const mounted = useRef(true);
  const seq = useRef(0);

  const byId = useMemo(
    () => new Map(statuses.map((item) => [item.id, item])),
    [statuses],
  );

  const refresh = useCallback(async () => {
    const token = ++seq.current;
    setLoading(true);
    setError("");
    try {
      const list = await api<PermissionStatus[]>(
        "settings/developer-permissions/status",
      );
      if (mounted.current && seq.current === token) setStatuses(list);
    } catch {
      if (mounted.current && seq.current === token) {
        setError(msg("Could not load developer permissions"));
      }
    } finally {
      if (mounted.current && seq.current === token) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      mounted.current = false;
      seq.current += 1;
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  async function request(id: string) {
    setPendingId(id);
    setNotice("");
    setError("");
    try {
      const result = await api<PermissionStatus>(
        "settings/developer-permissions/request",
        { id },
      );
      if (!mounted.current) return;
      await refresh();
      if (!mounted.current) return;
      if (result.status === "granted") {
        setNotice(msg("Permission granted"));
      } else if (result.openedSystemSettings) {
        setNotice(msg("Opened macOS Privacy & Security"));
      } else {
        setNotice(msg("Permission request sent"));
      }
    } catch {
      if (mounted.current) setError(msg("Could not request permission"));
    } finally {
      if (mounted.current) setPendingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <SettingsGroup
        actionInline
        title={
          <span className="flex items-center gap-2">
            <ShieldCheck className="size-4" />
            {msg("Terminal tools inherit Hunklo's macOS privacy envelope.")}
          </span>
        }
        description={msg(
          "Use these controls when a CLI, local app, or automation tool needs macOS privacy access. Hunklo does not ask at startup.",
        )}
        action={
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={loading}
            onClick={() => void refresh()}
          >
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            {msg("Refresh")}
          </Button>
        }
      >
        {permissionItems.map((item) => {
          const entry = byId.get(item.id);
          const status = entry?.status;
          const busy = pendingId === item.id;
          const granted = status === "granted" || status === "ready";
          const unsupported = status === "unsupported";
          const label =
            status === "denied" || status === "restricted"
              ? msg("Open settings")
              : msg(item.actionLabel);

          return (
            <div
              key={item.id}
              id={rowId(item.label)}
              data-settings-row=""
              className="flex flex-wrap items-center justify-between gap-4 py-3"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div className="mt-0.5 text-muted-foreground">{item.icon}</div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{msg(item.label)}</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${statusBadgeClass(status)}`}
                    >
                      {statusLabel(item.id, status)}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {msg(item.description)}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || granted || unsupported}
                onClick={() => void request(item.id)}
              >
                {granted ? msg("Granted") : label}
              </Button>
            </div>
          );
        })}
      </SettingsGroup>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
    </div>
  );
}
