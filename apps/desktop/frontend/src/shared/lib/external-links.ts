import { toast } from "sonner";
import { nativeWindow } from "../../app/platform";
import { api } from "../api/client";

export function openExternalLinks(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"]');
  if (!link || !/^https?:$/.test(link.protocol)) return;
  event.preventDefault();
  void api("terminal/open-link", { text: link.href }).catch((error) =>
    toast.error(error instanceof Error ? error.message : String(error)),
  );
}

export function initExternalLinks() {
  if (nativeWindow) window.addEventListener("click", openExternalLinks);
}
