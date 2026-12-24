import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function icon(shape: ReactNode) {
  return function RailIcon(props: IconProps) {
    return (
      <svg
        viewBox="0 0 20 20"
        width={20}
        height={20}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
      >
        {shape}
      </svg>
    );
  };
}

export const SearchIcon = icon(
  <>
    <circle className="rail-fill" cx="9" cy="9" r="5.75" />
    <path d="m13.25 13.25 4 4" />
  </>,
);

export const ProjectsIcon = icon(
  <path className="rail-fill" d="M2.75 5.75c0-.97.78-1.75 1.75-1.75h2.9c.5 0 .97.21 1.3.58l1.13 1.24c.33.37.8.58 1.3.58h4.37c.97 0 1.75.78 1.75 1.75v6.1c0 .97-.78 1.75-1.75 1.75h-11c-.97 0-1.75-.78-1.75-1.75z" />,
);

export const TasksIcon = icon(
  <>
    <circle className="rail-fill" cx="10" cy="10" r="7.25" />
    <path d="m6.9 10.3 2.1 2.1 4.1-4.5" />
  </>,
);

export const SkillsIcon = icon(
  <>
    <path className="rail-fill" d="M15.75 13.5H6c-.97 0-1.75.78-1.75 1.75V4.75c0-1.1.9-2 2-2h8.5a1 1 0 0 1 1 1z" />
    <path d="M15.75 13.5v3.75H6.1c-1.02 0-1.85-.83-1.85-1.85" />
    <path d="M7.75 6.25h4.5" />
  </>,
);

export const ActivityIcon = icon(
  <>
    <path className="rail-fill" d="M10 2.75a4.7 4.7 0 0 0-4.7 4.7c0 3.3-1.05 4.45-1.6 5.2-.33.45-.02 1.1.55 1.1h11.5c.57 0 .88-.65.55-1.1-.55-.75-1.6-1.9-1.6-5.2a4.7 4.7 0 0 0-4.7-4.7z" />
    <path d="M8.2 16.4a2 2 0 0 0 3.6 0" />
  </>,
);

export const SettingsIcon = icon(
  <>
    <path className="rail-fill" d="M8.6 3.35 8.2 5.1a5.3 5.3 0 0 0-1.5.87l-1.72-.53-1.4 2.42 1.32 1.23a5.4 5.4 0 0 0 0 1.82l-1.32 1.23 1.4 2.42 1.72-.53c.45.37.95.67 1.5.87l.4 1.75h2.8l.4-1.75a5.3 5.3 0 0 0 1.5-.87l1.72.53 1.4-2.42-1.32-1.23a5.4 5.4 0 0 0 0-1.82l1.32-1.23-1.4-2.42-1.72.53a5.3 5.3 0 0 0-1.5-.87l-.4-1.75z" />
    <circle cx="10" cy="10" r="2.1" />
  </>,
);
