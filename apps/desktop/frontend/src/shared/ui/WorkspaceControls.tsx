import { Hint } from "@/components/ui/Hint";
import { Button as StyledButton } from "./button";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant =
  "default" | "primary" | "accent" | "outline" | "ghost" | "danger";
const buttonVariants = {
  default: "secondary",
  primary: "default",
  accent: "default",
  outline: "outline",
  ghost: "ghost",
  danger: "destructive",
} as const;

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
  return (
    <StyledButton
      type={type}
      size={size === "md" ? "default" : size}
      variant={buttonVariants[variant]}
      className={cls}
      {...rest}
    />
  );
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
    <Hint label={tip} keys={shortcut}>
      <button
        type={type}
        className={cls}
        aria-label={rest["aria-label"] ?? tip}
        {...rest}
      >
        <Icon name={icon} size={iconSize ?? (size === "sm" ? 14 : 16)} />
      </button>
    </Hint>
  );
}

export type ChipTone =
  "default" | "accent" | "green" | "amber" | "red" | "violet";

export function Chip({
  tone = "default",
  className = "",
  children,
}: {
  tone?: ChipTone;
  className?: string;
  children: ReactNode;
}) {
  const cls = ["chip", tone !== "default" ? tone : "", className]
    .filter(Boolean)
    .join(" ");
  return <span className={cls}>{children}</span>;
}
