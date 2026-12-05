import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuContent } from "../../shared/ui/dropdown-menu";
import { Button } from "../../shared/ui/button";
import { Hint } from "../../shared/ui/Hint";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  MousePointer2, Ellipsis, Minus, Plus, ZoomIn,
} from "lucide-react";
import { api } from "../../shared/api/client";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import {
  apply,
  currentLayout,
} from "../../entities/workspace-layout/model/tabs-store";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useWorkspacePorts } from "../../shared/api/ports";
import { openSidebarTab } from "../right-sidebar/tabs";
import { localAddress, address } from "./navigation";
import "./browser.css";

type Session = { origin: string; id: string };
type History = NonNullable<NonNullable<Tab["location"]>["browser"]>;
const close = (s: Session) =>
  api("browser/close", { id: s.id }).catch(() => {});
function historyFor(ws: string): string[] {
  try {
    const values: unknown = JSON.parse(
      localStorage.getItem("browser.history." + ws) || "[]",
    );
    return Array.isArray(values)
      ? values.filter((v) => typeof v === "string").slice(0, 100)
      : [];
  } catch {
    return [];
  }
}
export default function BrowserPane({ tab }: { tab: Tab }) {
  const ws = tab.worktreeId;
  const settings = useSettingsStore((s) => s.settings);
  const initial = tab.location?.browser;
  const initialURL = initial?.entries[initial.index] ?? settings.browserHome;
  const [request, load] = useState(initialURL);
  const [input, edit] = useState(initialURL);
  const [session, setSession] = useState<Session & { upstream: string }>();
  const [annotate, arm] = useState(false),
    [ready, setReady] = useState(false),
    [error, fail] = useState(""),
    [link, pendingLink] = useState("");
  const [reload, retry] = useState(0);
  const [attempt, reconnect] = useState(0);
  const [reloadingFrame, setReloadingFrame] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const history = tab.location?.browser ?? {
    entries: initialURL ? [initialURL] : [],
    index: 0,
  };
  const page = history.entries[history.index] || "";
  const zoom = history.zoom ?? settings.browserZoom;
  const workspace = useWorkspacesStore((s) => s.byId[ws]);
  const ports = useWorkspacePorts(
    !page || settings.browserLabels ? ws : "",
    false,
  );
  const target = request ? new URL(request) : null;
  const origin = target?.origin || "";
  const shown = page ? new URL(page) : null;
  const label =
    shown &&
    ports.data?.some(
      (p) =>
        p.port ===
          Number(shown.port || (shown.protocol === "https:" ? 443 : 80)) &&
        p.workspace,
    )
      ? workspace?.displayName
      : "";
  const { refresh, refreshing } = useRefresh(() => {
    setReloadingFrame(true);
    setReady(false);
    fail("");
    if (!session) reconnect((n) => n + 1);
    load(page);
    retry((n) => n + 1);
  }, reloadingFrame && !error);
  function save(next: History, title?: string) {
    apply(ws, {
      type: "patch",
      id: tab.id,
      patch: {
        location: { ...tab.location, browser: next },
        generatedLabel: title || new URL(next.entries[next.index]).host,
      },
    });
  }
  function changeZoom(direction: -1 | 0 | 1) {
    const steps = [75, 90, 100, 110, 125, 150, 175, 200];
    const next = direction === 0 ? settings.browserZoom : direction > 0
      ? steps.find(value => value > zoom) : steps.reverse().find(value => value < zoom);
    if (page && next !== undefined) save({ ...history, zoom: next }, tab.generatedLabel || undefined);
  }
  function visit(url: string, title?: string) {
    const next =
      url === page
        ? history
        : {
            ...history,
            entries: [
              ...history.entries.slice(0, history.index + 1),
              url,
            ].slice(-100),
            index: Math.min(history.index + 1, history.entries.length, 99),
          };
    if (
      next !== history ||
      !tab.location?.browser ||
      (title && title !== tab.generatedLabel)
    )
      save(next, title);
    const entries = historyFor(ws);
    if (entries[0] !== url)
      localStorage.setItem(
        "browser.history." + ws,
        JSON.stringify(
          [url, ...entries.filter((u) => u !== url)].slice(0, 100),
        ),
      );
  }
  async function navigate(value: string) {
    try {
      const url = address(value, settings.browserSearch);
      if (!localAddress(url)) {
        await api("terminal/open-link", { text: url.href });
        edit(page);
        return;
      }
      if (!session && origin === url.origin) reconnect((n) => n + 1);
      visit(url.href);
      edit(url.href);
      load(url.href);
      retry((n) => n + 1);
    } catch (e) {
      fail(String(e));
    }
  }
  function step(index: number) {
    const value = history.entries[index];
    save({ ...history, index });
    edit(value);
    load(value);
    retry((n) => n + 1);
  }
  useEffect(() => {
    let live = true,
      opened: Session | undefined;
    setSession(undefined);
    setReady(false);
    arm(false);
    pendingLink("");
    fail("");
    if (origin)
      api<Session>("browser/preview", { text: origin })
        .then((s) => {
          if (!live) {
            void close(s);
            return;
          }
          opened = s;
          setSession({ ...s, upstream: origin });
        })
        .catch((e) => {
          if (live) fail(String(e));
        });
    function releaseOnExit() {
      if (opened)
        void fetch("/api/browser/close", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: opened.id }),
          keepalive: true,
        }).catch(() => {});
    }
    window.addEventListener("pagehide", releaseOnExit);
    return () => {
      window.removeEventListener("pagehide", releaseOnExit);
      live = false;
      if (opened) void close(opened);
    };
  }, [origin, attempt]);
  function controls() {
    if (session)
      frame.current?.contentWindow?.postMessage(
        { channel: "hunklo-controls", annotate, zoom },
        session.origin,
      );
  }
  useEffect(() => {
    controls();
  }, [session, annotate, zoom]);
  useEffect(() => {
    if (!session) return;
    const timeout = setTimeout(() => {
      if (!ready)
        fail(
          msg("The page did not start Design Mode. Check the server and its script policy."),
        );
    }, 10000);
    return () => clearTimeout(timeout);
  }, [session, ready]);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (
        !session ||
        event.origin !== session.origin ||
        event.source !== frame.current?.contentWindow ||
        event.data?.channel !== "hunklo-preview"
      )
        return;
      const { kind, data } = event.data;
      if (
        kind === "page" &&
        typeof data?.path === "string" &&
        data.path.startsWith("/")
      ) {
        const url = new URL(origin + data.path);
        if (url.origin !== origin) return;
        setReady(true);
        fail("");
        visit(
          url.href,
          typeof data.title === "string" ? data.title.slice(0, 120) : undefined,
        );
        if (
          document.activeElement?.getAttribute("aria-label") !==
          "Search or enter URL"
        )
          edit(url.href);
      }
      if (kind === "cancel") arm(false);
      if (kind === "link" && typeof data === "string") {
        try {
          const dest = new URL(data);
          if (
            !["https:", "http:"].includes(dest.protocol) ||
            dest.username ||
            dest.password
          )
            return;
          pendingLink(
            dest.origin === session.origin
              ? origin + dest.pathname + dest.search + dest.hash
              : dest.href,
          );
        } catch {}
      }
      if (
        kind === "selection" &&
        annotate &&
        typeof data?.selector === "string" &&
        typeof data.html === "string"
      ) {
        const layout = currentLayout(ws);
        const recent =
          layout?.groups.find((g) => g.id === tab.groupId)?.recentTabIds || [];
        const store = useThreadsStore.getState();
        const chats =
          layout?.tabs.filter((t) => t.contentType === "agent-session") || [];
        const chat =
          recent
            .slice()
            .reverse()
            .map((id) => chats.find((t) => t.id === id))
            .find(Boolean) ??
          chats.find((t) => t.entityId === store.activeThreadId) ??
          chats.sort(
            (a, b) =>
              (b.lastFocusedAt ?? b.createdAt) -
              (a.lastFocusedAt ?? a.createdAt),
          )[0];
        const thread = chat && store.threadsById[chat.entityId];
        arm(false);
        if (!thread) {
          fail(msg("Open a chat in this workspace to attach an element."));
          return;
        }
        const draft = store.getDraft(thread.repo, thread.id);
        const selector = data.selector.slice(0, 500);
        const content = JSON.stringify(
          {
            url: page,
            selector,
            html: data.html.slice(0, 6000),
            styles: Object.fromEntries(
              Object.entries(data.css || {})
                .slice(0, 20)
                .filter(([k, v]) => k.length < 64 && typeof v === "string")
                .map(([k, v]) => [k, String(v).slice(0, 200)]),
            ),
          },
          null,
          2,
        ).slice(0, 16000);
        store.setDraft(thread.repo, thread.id, {
          ...draft,
          attachments: [
            ...(draft.attachments ?? []),
            { kind: "browser_element", label: selector, content },
          ],
        });
        void openSidebarTab(ws, "agent-session", thread.id, thread.title).catch(
          (e) => fail(String(e)),
        );
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  });
  const src =
    session?.upstream === origin && target ? new URL(session.origin) : null;
  if (src && target && session) {
    src.pathname = target.pathname;
    src.search = target.search;
    src.hash = target.hash;
    src.searchParams.set("__hunklo_preview", session.id);
  }
  return (
    <section className="browser-pane" aria-label={msg("Workspace browser")}>
      <form
        className="browser-toolbar relative z-10 flex shrink-0 items-center gap-1 border-b border-border/70 bg-background/95 px-2 py-1"
        onSubmit={(e) => {
          e.preventDefault();
          void navigate(input);
        }}
      >
        <Hint label={msg("Back")}>
          <Button variant="muted-field-icon" size="icon-xs"
            type="button"
            aria-label={msg("Back")}
            disabled={!history.index}
            onClick={() => step(history.index - 1)}
          >
            <ArrowLeft className="size-3.5" />
          </Button>
        </Hint>
        <Hint label={msg("Forward")}>
          <Button variant="muted-field-icon" size="icon-xs"
            type="button"
            aria-label={msg("Forward")}
            disabled={history.index >= history.entries.length - 1}
            onClick={() => step(history.index + 1)}
          >
            <ArrowRight className="size-3.5" />
          </Button>
        </Hint>
        <Hint label={msg("Reload")}>
          <Button variant="muted-field-icon" size="icon-xs"
            type="button"
            aria-label={msg("Reload")}
            disabled={!page || refreshing} aria-busy={refreshing} onClick={() => void refresh()}
          >
            <RefreshIcon busy={refreshing} className="size-3.5" />
          </Button>
        </Hint>
        <label className="browser-address relative mx-1 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-transparent bg-muted px-2.5 focus-within:border-border">
          <Globe className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            aria-label={msg("Search or enter URL")}
            placeholder={msg("Search or enter URL")}
            onFocus={(event) => event.target.select()}
            list={"history-" + tab.id}
            value={input}
            onChange={(e) => edit(e.target.value)}
          />
          {settings.browserLabels && label && <span>{label}</span>}
          {zoom !== 100 && page && <span className="flex items-center gap-1 text-xs text-muted-foreground"><ZoomIn className="size-3.5" />{zoom}%</span>}
        </label>
        <datalist id={"history-" + tab.id}>
          {historyFor(ws).map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <Button variant="muted-field-icon" size="icon-xs"
          type="button"
          aria-label={msg("Annotate")}
          aria-pressed={annotate}
          disabled={!ready}
          onClick={() => arm(!annotate)}
        >
          <MousePointer2 className="size-3.5" />
          
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" size="icon-xs" variant="muted-field-icon" aria-label={msg("Browser menu")}><Ellipsis className="size-3.5" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!page} aria-label={msg("Zoom {{v0}}%", { v0: zoom })} onSelect={event => event.preventDefault()} onKeyDown={event => {
              if (["-", "+", "=", "0"].includes(event.key)) {
                event.preventDefault();
                changeZoom(event.key === "-" ? -1 : event.key === "0" ? 0 : 1);
              }
            }}>
              <ZoomIn className="size-3.5" />{msg("Zoom")}<span className="ml-auto flex items-center">
                <Button size="icon-xs" variant="ghost" tabIndex={-1} aria-label={msg("Zoom out")} disabled={zoom <= 75} onClick={() => changeZoom(-1)}><Minus /></Button>
                <Button size="xs" variant="ghost" tabIndex={-1} aria-label={msg("Reset zoom")} onClick={() => changeZoom(0)}><span className="min-w-8 tabular-nums">{zoom}%</span></Button>
                <Button size="icon-xs" variant="ghost" tabIndex={-1} aria-label={msg("Zoom in")} disabled={zoom >= 200} onClick={() => changeZoom(1)}><Plus /></Button>
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </form>
      {error && (
        <div role="alert" className="browser-notice">
          {error}
        </div>
      )}
      {link && (
        <div className="browser-notice">
          {link}
          <button
            onClick={() => {
              pendingLink("");
              void navigate(link);
            }}
          >
            {msg("Open link")}
          </button>
          <button onClick={() => pendingLink("")}>{msg("Cancel")}</button>
        </div>
      )}
      {annotate && (
        <div role="status" className="browser-notice">{msg("Click an element to attach it to chat.")}</div>
      )}
      {src ? (
        <iframe
          key={reload}
          ref={frame}
          sandbox="allow-scripts allow-same-origin allow-forms"
          aria-label={msg("Localhost preview")}
          src={src.href}
          onLoad={() => { setReloadingFrame(false); controls(); }}
          onError={() => setReloadingFrame(false)}
        />
      ) : (
        page ? <div className="browser-empty">{msg("Opening local preview…")}</div> :
        <div className="min-h-0 flex-1 overflow-auto bg-background">
          <div className="mx-auto flex max-w-[680px] flex-col gap-8 px-6 pt-14 pb-12">
            {ports.data?.some(p => p.workspace) && <section className="flex flex-col gap-2">
              <h2 className="px-2 text-2xs text-muted-foreground"><strong className="uppercase">{msg("This workspace")}</strong> · {workspace?.displayName}</h2>
              <div className="flex flex-col gap-0.5 rounded-2xl border border-border bg-card p-1.5">
                {ports.data.filter(p => p.workspace).map(p => <button key={p.port} className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-accent" onClick={() => void navigate("http://localhost:" + p.port)}><Globe className="size-4" />{msg("localhost:")}{p.port}</button>)}
              </div>
            </section>}
            {historyFor(ws).length > 0 && <section className="flex flex-col gap-2">
              <h2 className="px-2 text-2xs font-semibold uppercase text-muted-foreground">{msg("Recently visited")}</h2>
              <div className="grid grid-cols-2 gap-2 @md:grid-cols-4">{historyFor(ws).slice(0, 8).map(url => <button key={url} className="flex h-24 min-w-0 flex-col items-center justify-center gap-3 rounded-2xl px-2 text-sm hover:bg-accent" onClick={() => void navigate(url)}><Globe className="size-8 text-muted-foreground" /><span className="max-w-full truncate">{url}</span></button>)}</div>
            </section>}
            {!ports.data?.some(p => p.workspace) && !historyFor(ws).length && <div className="flex flex-col items-center gap-2.5 px-4 pt-16 text-center">
              <div className="mb-1.5 grid size-13 place-items-center rounded-full border border-border text-muted-foreground"><Globe className="size-5" /></div>
              <p className="text-base font-semibold">{msg("New Tab")}</p>
              <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{msg("Search or enter an address above.")}</p>
            </div>}
          </div>
        </div>
      )}
    </section>
  );
}
