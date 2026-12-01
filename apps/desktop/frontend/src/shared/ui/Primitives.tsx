import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { ProviderBrand } from "../../entities/session/model/types";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "default" | "primary" | "accent" | "outline" | "ghost" | "danger";
export type ButtonSize = "md" | "sm" | "lg";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export function Button({
  variant = "default",
  size = "md",
  className = "",
  type = "button",
  ...rest
}: ButtonProps) {
  const cls = [
    "btn",
    variant !== "default" ? variant : "",
    size !== "md" ? size : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <button type={type} className={cls} {...rest} />;
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  iconSize?: 12 | 14 | 16 | 18;
  size?: "md" | "sm";
  active?: boolean;
  tip?: string;
  shortcut?: string;
};

export function IconButton({
  icon,
  iconSize,
  size = "md",
  active = false,
  tip,
  shortcut,
  className = "",
  type = "button",
  ...rest
}: IconButtonProps) {
  const cls = [
    "ib",
    "nd",
    size === "sm" ? "sm" : "",
    active ? "on" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type={type}
      className={cls}
      data-tip={tip}
      data-k={shortcut}
      aria-label={rest["aria-label"] ?? tip}
      {...rest}
    >
      <Icon name={icon} size={iconSize ?? (size === "sm" ? 14 : 16)} />
    </button>
  );
}

export type ChipTone = "default" | "accent" | "green" | "amber" | "red" | "violet";

export function Chip({
  tone = "default",
  className = "",
  children,
}: {
  tone?: ChipTone;
  className?: string;
  children: ReactNode;
}) {
  const cls = ["chip", tone !== "default" ? tone : "", className].filter(Boolean).join(" ");
  return <span className={cls}>{children}</span>;
}

type PillProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  open?: boolean;
  tone?: "default" | "warn" | "danger";
};

export function Pill({
  open = false,
  tone = "default",
  className = "",
  type = "button",
  ...rest
}: PillProps) {
  const cls = [
    "pill",
    "nd",
    open ? "open" : "",
    tone !== "default" ? tone : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <button type={type} className={cls} {...rest} />;
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={`toggle ${checked ? "on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    />
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  className = "",
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div className={`seg-in nd ${className}`.trim()}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          className={value === opt.value ? "on" : ""}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export type ThreadStatus = "running" | "approval" | "done" | "error" | "idle";

export function StatusDot({ status, className = "" }: { status: ThreadStatus; className?: string }) {
  return <span className={`dot ${status} ${className}`.trim()} />;
}

export function EffortBars({ level, count }: { level: number; count: number }) {
  return (
    <span className="effort-bars" aria-hidden="true">
      {Array.from({ length: Math.max(4, count) }, (_, index) => index + 1).map((i) => (
        <i key={i} style={i <= level ? { background: `var(--effort-${Math.min(level, 4)})` } : undefined} />
      ))}
    </span>
  );
}

function resolveBrand(brand?: ProviderBrand, mono?: string): ProviderBrand {
  if (brand) return brand;
  const m = (mono || "").toUpperCase();
  if (m === "CC") return "claude";
  if (m === "AN") return "anthropic";
  if (m === "CX") return "codex";
  if (m === "OA") return "openai";
  if (m === "OR") return "openrouter";
  if (m === "OL") return "ollama";
  if (m === "GM") return "gemini";
  if (m === "DS") return "deepseek";
  if (m === "MS") return "mistral";
  if (m === "XA") return "xai";
  if (m === "GQ") return "groq";
  return "custom";
}

function ProviderLogoSvg({ brand }: { brand: ProviderBrand }) {
  switch (brand) {
    case "codex":
    case "openai":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
        </svg>
      );
    case "claude":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 1.5l1.35 7.22 4.62-5.66-2.57 6.86 6.86-2.57-5.66 4.62L23.82 12l-7.22 1.35 5.66 4.62-6.86-2.57 2.57 6.86-4.62-5.66L12 23.82l-1.35-7.22-4.62 5.66 2.57-6.86-6.86 2.57 5.66-4.62L.18 12l7.22-1.35-5.66-4.62 6.86 2.57-2.57-6.86 4.62 5.66z" />
        </svg>
      );
    case "anthropic":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M13.83 4h3.14L22.5 20h-3.18l-1.14-3.27h-4.46L13.83 4zm1.58 4.35l-1.29 5.56h3.17l-1.88-5.56zM7.15 4h3.22L15.9 20h-3.16l-1.1-3.36H5.88L4.78 20H1.5L7.15 4zm1.61 4.18L6.7 13.94h4.12L8.76 8.18z" />
        </svg>
      );
    case "openrouter":
      return (
        <svg
          className="pv-svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12h6c2 0 3.5-5 7-5h5" />
          <path d="M18 4l3 3-3 3" />
          <path d="M9 12c2 0 3.5 5 7 5h5" />
          <path d="M18 14l3 3-3 3" />
        </svg>
      );
    case "ollama":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M8.2 3.5c-1.1 0-1.9 1.2-1.6 2.8l.5 2.7c-1.6 1.1-2.6 3-2.6 5.2v5.3c0 .8.7 1.5 1.5 1.5h12c.8 0 1.5-.7 1.5-1.5v-5.3c0-2.2-1-4.1-2.6-5.2l.5-2.7c.3-1.6-.5-2.8-1.6-2.8-1 0-1.8 1-2.1 2.4l-.4 1.6a6.4 6.4 0 0 0-2.6 0l-.4-1.6C10 4.5 9.2 3.5 8.2 3.5zm1.3 9.7a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4zm5 0a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4zm-2.5 2.6c1 0 1.8.6 1.8 1.3s-.8 1.2-1.8 1.2-1.8-.5-1.8-1.2.8-1.3 1.8-1.3z" />
        </svg>
      );
    case "gemini":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2c.7 5.2 4.8 9.3 10 10-5.2.7-9.3 4.8-10 10-.7-5.2-4.8-9.3-10-10 5.2-.7 9.3-4.8 10-10z" />
        </svg>
      );
    case "deepseek":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M19.8 8.2c-1.6-2.6-4.7-4.2-8.2-4.2C6.4 4 2.5 7.6 2.5 12c0 4.5 3.9 8 9.1 8 4 0 7.4-2.1 8.8-5.1-1.3.7-2.8 1-4.3.9-2.8-.2-4.7-1.9-5.3-3.8 1.5.5 3.1.4 4.6-.2 2-.8 3.6-2.1 4.4-3.6z" />
        </svg>
      );
    case "mistral":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M3 4h3.6v3.6H3V4zm14.4 0H21v3.6h-3.6V4zM3 7.6h7.2v3.6H3V7.6zm10.8 0H21v3.6h-7.2V7.6zM3 11.2h18v3.6H3v-3.6zM3 14.8h3.6V20H3v-5.2zm7.2 0h3.6V20h-3.6v-5.2zm7.2 0H21V20h-3.6v-5.2z" />
        </svg>
      );
    case "xai":
      return (
        <svg className="pv-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M4 4h3.5l5.4 7.5L18.4 4H21l-6.8 9.3L21 20h-3.5l-5.7-7.8L6.1 20H3.5l7.1-9.6L4 4z" />
        </svg>
      );
    case "groq":
      return (
        <svg
          className="pv-svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M17.5 12a5.5 5.5 0 1 1-2-4.2" />
          <path d="M17.5 12v4a3.5 3.5 0 0 1-3.5 3.5H12" />
        </svg>
      );
    default:
      return (
        <svg
          className="pv-svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3v4" />
          <path d="M12 17v4" />
          <path d="M3 12h4" />
          <path d="M17 12h4" />
          <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export function ProviderBadge({
  brand,
  mono,
  tint,
  size = "sm",
}: {
  brand?: ProviderBrand;
  mono?: string;
  tint: string;
  size?: "sm" | "lg";
}) {
  const resolved = resolveBrand(brand, mono);
  return (
    <span
      className={`pv-mono ${size === "lg" ? "lg" : ""}`.trim()}
      style={{ background: tint }}
    >
      <ProviderLogoSvg brand={resolved} />
    </span>
  );
}
