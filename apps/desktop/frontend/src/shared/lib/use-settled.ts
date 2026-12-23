import { useState } from "react";

export function useSettled<T extends string | number | boolean>(value: T, settled: boolean) {
  const [held, hold] = useState(value);
  if (settled && held !== value) hold(value);
  return settled ? value : held;
}
