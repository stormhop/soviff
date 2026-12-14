import type { ReactNode } from "react";

function StatusIcon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={13}
      height={13}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.45}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function AwakeIcon({ active }: { active: boolean }) {
  return (
    <StatusIcon className={active ? "text-foreground" : undefined}>
      <path d="M1.5 11h13M4 13.5h8M8 1.5V3M2.6 4l1 1M13.4 4l-1 1M1.5 8h1m11 0h1" />
      <path d="M4.6 11a3.7 3.7 0 1 1 6.8 0" fill={active ? "currentColor" : "none"} />
    </StatusIcon>
  );
}

export function ResourcesIcon() {
  return (
    <StatusIcon>
      <path d="M1.5 13.5V3m0 10.5h13M5 10V7m4 3V2m4 8V5" />
    </StatusIcon>
  );
}

export function TerminalIcon() {
  return (
    <StatusIcon>
      <rect x="1.25" y="2.25" width="13.5" height="11.5" rx="2.5" />
      <path d="m4.5 6 2 2-2 2m4 0h3" />
    </StatusIcon>
  );
}

export function PortsIcon() {
  return (
    <StatusIcon className="shrink-0 text-muted-foreground">
      <circle cx="3.5" cy="8" r="2" />
      <circle cx="12.5" cy="3.5" r="2" />
      <circle cx="12.5" cy="12.5" r="2" />
      <path d="M5.5 8H8m2.5-4.5H10a2 2 0 0 0-2 2v5a2 2 0 0 0 2 2h.5" />
    </StatusIcon>
  );
}

export function UpdateIcon() {
  return (
    <StatusIcon>
      <path d="M10.5 2a6.5 6.5 0 1 1-5 0M8 1.5v9M5 7.5l3 3 3-3" />
    </StatusIcon>
  );
}

export function DetailsIcon() {
  return (
    <StatusIcon>
      <path d="M2.5 12a6.5 6.5 0 1 1 11 0M8 9l3-3M5 13.5h6" />
      <circle cx="8" cy="9" r="1" fill="currentColor" />
    </StatusIcon>
  );
}

export function DockStatusIcon({ pinned }: { pinned: boolean }) {
  return (
    <StatusIcon>
      <rect x="1.25" y="2" width="13.5" height="12" rx="2.5" />
      <path d="M1.5 10.5h13" />
      <path d={pinned ? "m6 5.5 2 2 2-2" : "M5 12.25h6"} />
    </StatusIcon>
  );
}
