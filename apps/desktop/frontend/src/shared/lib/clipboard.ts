import { nativeWindow } from "../../app/platform";
import { api } from "../api/client";

export async function copyText(text: string) {
  if (nativeWindow) await api("copy", { text });
  else await navigator.clipboard.writeText(text);
}
