import type { ComponentProps } from "react";

export function NativeCheckbox(props: Omit<ComponentProps<"input">, "type">) {
  return <input type="checkbox" {...props} />;
}
