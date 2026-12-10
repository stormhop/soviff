import { msg } from "../../shared/i18n/use-translate";
import { api } from "../../shared/api/client";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { openSidebarTab } from "../right-sidebar/tabs";

export function localAddress(url: URL) {
  return (
    ["http:", "https:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    !url.username &&
    !url.password
  );
}
export function address(input: string, engine = "Google") {
  const value = input.trim();
  if (!value) throw Error(msg("Enter a URL or search term"));
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/?#]|$)/i.test(value))
    return new URL("http://" + value);
  if (/^[\w-]+(?:\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(value))
    return new URL("https://" + value);
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw Error(msg("Enter an HTTP or HTTPS URL"));
    return url;
  }
  const url = new URL(
    engine === "DuckDuckGo"
      ? "https://duckduckgo.com/"
      : engine === "Bing"
        ? "https://www.bing.com/search"
        : "https://www.google.com/search",
  );
  url.searchParams.set("q", value);
  return url;
}
export function openBrowserTab(ws: string, url: string) {
  return openSidebarTab(
    ws,
    "browser",
    crypto.randomUUID(),
    new URL(url).host,
    false,
    false,
    { browser: { entries: [url], index: 0 } },
  );
}
export function routeLink(ws: string | undefined, href: string) {
  const url = new URL(href);
  return ws &&
    localAddress(url) &&
    useSettingsStore.getState().settings.browserRouting === "hunklo"
    ? openBrowserTab(ws, url.href)
    : api("terminal/open-link", { text: url.href });
}
export function openPort(ws: string, port: number) {
  void openBrowserTab(ws, "http://127.0.0.1:" + port + "/").catch((e) =>
    useWorkspaceStore.getState().setToast(String(e)),
  );
}
