import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function RailIcon({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export function ProjectsIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <path d="M7 4.5h11a2 2 0 0 1 2 2v1.5" />
      <path d="M3.5 10a2 2 0 0 1 2-2h3.7l1.6 1.8h7.7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <circle cx="8.5" cy="14.5" r="1.3" fill="currentColor" stroke="none" />
      <path d="M10.3 14.5h3.4" />
      <circle cx="15.6" cy="14.5" r="1.3" />
    </RailIcon>
  );
}

export function JumpIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <circle cx="10" cy="10" r="5.75" />
      <path d="M14.3 14.3 19.5 19.5" />
      <path d="M19.5 15.2v4.3h-4.3" />
      <circle cx="10" cy="10" r="1.4" fill="currentColor" stroke="none" />
    </RailIcon>
  );
}

export function AgentsIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <path d="M5.5 4.75h13a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H11l-4.25 3v-3H5.5a2 2 0 0 1-2-2v-8.5a2 2 0 0 1 2-2z" />
      <path
        d="M12 7.6c.35 1.75 1.4 2.8 3.15 3.15-1.75.35-2.8 1.4-3.15 3.15-.35-1.75-1.4-2.8-3.15-3.15 1.75-.35 2.8-1.4 3.15-3.15z"
        fill="currentColor"
        strokeWidth={1}
      />
    </RailIcon>
  );
}

export function TasksIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <path d="M3.5 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v2.2a2.8 2.8 0 0 0 0 5.6V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-2.2a2.8 2.8 0 0 0 0-5.6z" />
      <path d="m8.75 12 2.1 2.1 4.4-4.4" />
    </RailIcon>
  );
}

export function BoardIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <rect x="3.5" y="4" width="4.6" height="11.5" rx="1.6" />
      <rect x="9.7" y="4" width="4.6" height="7.5" rx="1.6" />
      <rect x="9.7" y="14" width="4.6" height="5.5" rx="1.6" fill="currentColor" />
      <rect x="15.9" y="4" width="4.6" height="15.5" rx="1.6" />
    </RailIcon>
  );
}

export function DashboardIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none" />
      <path d="M8.6 8.6a4.8 4.8 0 0 0 0 6.8M15.4 8.6a4.8 4.8 0 0 1 0 6.8" />
      <path d="M5.75 5.75a8.85 8.85 0 0 0 0 12.5M18.25 5.75a8.85 8.85 0 0 1 0 12.5" />
    </RailIcon>
  );
}

export function ActivityIcon(props: IconProps) {
  return (
    <RailIcon {...props}>
      <path d="M3.5 13.5 5.9 6.3a2 2 0 0 1 1.9-1.3h8.4a2 2 0 0 1 1.9 1.3l2.4 7.2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
      <path d="M3.5 13.5h4.2l1.4 2h5.8l1.4-2h4.2" />
      <path d="M8.2 10.3h1.9l1.1-2.3 1.7 4 1.1-1.7h1.8" />
    </RailIcon>
  );
}
