import { msg } from "../../shared/i18n/use-translate";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select";
import { apply } from "../../entities/workspace-layout/model/tabs-store";
import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../shared/ui/popover";
import { Hint } from "../../shared/ui/Hint";
import { PanelLeft, Settings2, WrapText, Space } from "lucide-react";
import { api } from "../../shared/api/client";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import type {
  Thread,
  ThreadSnapshot,
} from "../../entities/session/model/types";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { FileEntry } from "../../entities/diff/model/types";
import { openSidebarTab } from "../right-sidebar/tabs";
import { Section } from "./Section";
import { dirtyTabPaths, useDirty } from "../editor/buffers";
import { fileDiffScopeLabel } from "./file-diff-entity";
import { formatNotes, treeRows, type Note } from "./review";
import "../editor/editor.css";
import "./diff.css";
const remembered = new Map<
  string,
  { scroll: number; collapsed: Set<string> }
>();
export default function CombinedDiff({
  tab,
  repo,
  agents,
}: {
  tab: Tab;
  repo: string;
  agents: { id: string; name: string }[];
}) {
  const ws = tab.worktreeId,
    entity =
      tab.entityId.startsWith("diff:") || tab.entityId.startsWith("turn:")
        ? tab.entityId
        : "diff:working";
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [refType, chooseRefType] = useState("commit");
  const setEntity = (entityId: string) => {
    if (entityId === entity) return;
    setOptionsOpen(false);
    if (dirtyTabPaths(tab, useDirty.getState()).length) {
      const label = entityId.startsWith("diff:range:") ? entityId.slice("diff:range:".length) : fileDiffScopeLabel(entityId);
      void openSidebarTab(ws, "diff", entityId, label).catch(error => fail(String(error)));
      return;
    }
    apply(ws, {
      type: "patch",
      id: tab.id,
      patch: { entityId, isPreview: false },
    });
  };
  const [ref, base] = useState(""),
    [wideTree, showWideTree] = useState(true),
    [compactTree, showCompactTree] = useState(false),
    [compactSplit, setCompactSplit] = useState<boolean>(),
    [compact, setCompact] = useState(false),
    [closed, folders] = useState(new Set<string>()),
    [collapsed, collapse] = useState(
      remembered.get(tab.id)?.collapsed || new Set<string>(),
    ),
    [width, resize] = useState(
      Number(localStorage.getItem("diff-tree-width")) || 170,
    ),
    [error, fail] = useState(""),
    [sending, sendBusy] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    nav = useRef<HTMLDivElement>(null);
  const qc = useQueryClient(),
    settings = useSettingsStore((s) => s.settings),
    threads = useThreadsStore((s) => s.threadsById);
  const whitespace = settings.diffShowWhitespace;
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = container.current!;
    const measure = () => setCompact(node.clientWidth <= 620);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const tree = compact ? compactTree : wideTree;
  const show = compact ? showCompactTree : showWideTree;
  const split = compact && compactSplit !== undefined ? compactSplit : settings.reviewLayout === "split";
  const files = useQuery({
    queryKey: ["combined-diff", ws, entity, "files"],
    queryFn: ({ signal }) =>
      api<FileEntry[]>(
        "diff/files",
        { workspaceId: ws, entityId: entity },
        signal,
      ),
  });
  useEffect(() => {
    if (!files.data?.length) return;
    const changed = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (
        detail?.workspaceId !== ws ||
        !(entity === "diff:working" || entity === "diff:unstaged" || entity.startsWith("diff:all:") || entity.startsWith("diff:base:"))
      ) return;
      const paths = detail.paths as string[] | undefined;
      if (!paths?.length) return;
      const affected = files.data.filter((file) => paths.some((path) => path === "." || path === file.path || file.path.startsWith(path + "/")));
      if (!affected.length) return;
      window.setTimeout(() => {
        void (async () => {
          await Promise.all(affected.map((file) => api("diff/section", { workspaceId: ws, entityId: entity, path: file.path, name: file.previousPath })));
          const key = ["diff-comments", ws, entity];
          await qc.cancelQueries({ queryKey: key, exact: true });
          const refreshed = await api<Note[]>("diff/comments", { workspaceId: ws, entityId: entity });
          qc.setQueryData(key, refreshed);
        })();
      }, 0);
    };
    window.addEventListener("workspace-fs-changed", changed);
    return () => window.removeEventListener("workspace-fs-changed", changed);
  }, [files.data, qc, ws, entity]);
  const notes = useQuery({
    queryKey: ["diff-comments", ws, entity],
    queryFn: () =>
      api<Note[]>("diff/comments", { workspaceId: ws, entityId: entity }),
  });
  const openNotes = (notes.data || []).filter((n) => n.status !== "resolved");
  const rows = useMemo(
    () =>
      treeRows(
        (files.data || []).map((f) => f.path),
        closed,
      ),
    [files.data, closed],
  );
  const sections = useVirtualizer({
    useAnimationFrameWithResizeObserver: true,
    count: files.data?.length || 0,
    getScrollElement: () => host.current,
    estimateSize: (i) => {
      const f = files.data?.[i];
      return (
        36 +
        Math.max(
          60,
          Math.min(4000, ((f?.added ?? 0) + (f?.deleted ?? 0) + 8) * 20 + 12),
        )
      );
    },
    overscan: 1,
    getItemKey: (i) => files.data?.[i].path || i,
  });
  const treeList = useVirtualizer({
    useAnimationFrameWithResizeObserver: true,
    count: rows.length,
    getScrollElement: () => nav.current,
    estimateSize: () => 25,
    overscan: 8,
  });
  const scrollMemory = useRef(remembered.get(tab.id)?.scroll || 0);
  useEffect(() => {
    if (!files.data) return;
    const index = files.data.findIndex(
      (f) => f.path === (tab.location?.diffPath ?? tab.entityId),
    );
    if (scrollMemory.current && !tab.location?.diffPath)
      sections.scrollToOffset(scrollMemory.current);
    else if (index >= 0) jump(index);
  }, [!!files.data, tab.entityId, tab.location?.diffPath]);
  function jump(index: number) {
    const go = () => {
      const offset = sections.getOffsetForIndex(index, "start")?.[0];
      if (offset !== undefined) sections.scrollToOffset(offset);
    };
    go();
    requestAnimationFrame(() => requestAnimationFrame(go));
  }
  function toggle(set: Set<string>, key: string) {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  }
  function setWidth(n: number) {
    const value = Math.max(100, Math.min(420, n));
    resize(value);
    localStorage.setItem("diff-tree-width", String(value));
  }
  async function send(target: string) {
    if (sending || !target) return;
    sendBusy(true);
    fail("");
    try {
      const prepared = (
        await api<Note[]>("diff/prepare", { workspaceId: ws, entityId: entity })
      ).filter((n) => n.status !== "resolved");
      if (!prepared.length) return;
      let id = target;
      let projectPath = threads[target]?.repo;
      if (target.startsWith("new:")) {
        const t = await api<Thread>("chat/create", {
          workspaceId: ws,
          title: msg("Review notes"),
          provider: target.slice(4),
        });
        id = t.id;
        projectPath = t.repo;
      }
      const next = await api<ThreadSnapshot>("thread/send", {
        id,
        repo: projectPath || repo,
        prompt: "Address the review comments.",
        attachments: [
          {
            kind: "review_comments",
            label: msg("Review comments"),
            content: formatNotes(prepared),
          },
        ],
      });
      useThreadsStore.getState().hydrateSnapshot(next);
      await api("diff/comment", {
        workspaceId: ws,
        entityId: entity,
        action: "sent",
        ids: prepared.map((n) => n.id),
      });
      await qc.invalidateQueries({ queryKey: ["diff-comments", ws, entity] });
      await openSidebarTab(ws, "agent-session", id, next.thread.title);
    } catch (e) {
      fail(String(e));
    } finally {
      sendBusy(false);
    }
  }
  const offset = sections.scrollOffset || 0;
  const candidates = sections
    .getVirtualItems()
    .filter((v) => !collapsed.has(files.data![v.index].path));
  const distance = (v: (typeof candidates)[number]) =>
    Math.max(
      0,
      offset - v.end,
      v.start - offset - (host.current?.clientHeight || 0),
    );
  const live = new Set(
    candidates
      .sort((a, b) => distance(a) - distance(b))
      .slice(0, 6)
      .map((v) => v.index),
  );
  return (
    <section className="combined-diff" ref={container}>
      <header className="combined-toolbar flex shrink-0 items-center justify-between gap-3 border-b border-border bg-background/50 px-3 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Hint label={msg("Toggle file tree")}>
            <button
              aria-label={msg("Toggle file tree")}
              aria-pressed={tree}
              onClick={() => show(!tree)}
            >
              <PanelLeft size={14} />
            </button>
          </Hint>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {files.data?.length ?? "…"}{msg(" changed")}{" "}
            {files.data?.length === 1 ? msg("file") : msg("files")}
          </span>
          {openNotes.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="send-notes-sm" aria-label={msg("Send notes to")} disabled={sending}>{msg("Send ")}{openNotes.length}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-[220px]">
                {Object.values(threads).filter((t) => t.workspaceId === ws && !t.archived).map((t) => (
                  <DropdownMenuItem key={t.id} onSelect={() => void send(t.id)}>{t.title}</DropdownMenuItem>
                ))}
                {agents.map((a) => (
                  <DropdownMenuItem key={a.id} onSelect={() => void send("new:" + a.id)}>{msg("New chat ▸ ")}{a.name}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            className="text-xs text-muted-foreground hover:text-foreground"
            disabled={!files.data?.length}
            onClick={() =>
              collapse(
                files.data?.every((f) => collapsed.has(f.path))
                  ? new Set()
                  : new Set(files.data?.map((f) => f.path)),
              )
            }
          >
            {files.data?.length &&
            files.data.every((f) => collapsed.has(f.path))
              ? msg("Expand All")
              : msg("Collapse All")}
          </button>
          <button
            className="rounded border border-border px-2 py-0.5 text-center text-xs text-muted-foreground hover:text-foreground"
            aria-label={msg("Diff layout")}
            onClick={() => {
              if (compact) setCompactSplit(!split);
              else void useSettingsStore.getState().updateSettings({ reviewLayout: split ? "unified" : "split" });
            }}
          >
            {split ? msg("Inline") : msg("Side by Side")}
          </button>
          <button
            className="combined-pref"
            aria-label={msg("Word wrap")}
            aria-pressed={settings.wrapLines}
            onClick={() =>
              void useSettingsStore
                .getState()
                .updateSettings({ wrapLines: !settings.wrapLines })
            }
          >
            <WrapText size={14} />
            <span>{msg("Wrap ")}{settings.wrapLines ? msg("On") : msg("Off")}</span>
          </button>
          <button
            className="combined-pref"
            aria-label={msg("Whitespace")}
            aria-pressed={whitespace}
            onClick={() => void useSettingsStore.getState().updateSettings({ diffShowWhitespace: !whitespace })}
          >
            <Space size={14} />
            <span>{msg("Whitespace ")}{whitespace ? msg("On") : msg("Off")}</span>
          </button>
          <Popover open={optionsOpen} onOpenChange={setOptionsOpen}>
            <PopoverTrigger asChild>
              <button
                aria-label={msg("Diff options")}
                className="text-muted-foreground"
              >
                <Settings2 size={14} />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="grid w-56 gap-2 p-3 text-xs">
              <SelectField
                aria-label={msg("Comparison")}
                value={entity}
                onValueChange={setEntity}
                size="xs"
                options={[...new Set(["diff:working", "diff:staged", "diff:unstaged", entity])].map(
                  (v) => ({ value: v, label: v.slice(5) }),
                )}
              />
              <SelectField
                aria-label={msg("Revision type")}
                value={refType}
                onValueChange={chooseRefType}
                size="xs"
                options={[
                  { value: "commit", label: msg("Commit ref") },
                  { value: "base", label: msg("Base ref") },
                ]}
              />
              <input
                aria-label={msg("Compare revision")}
                placeholder={msg("Commit or base..head")}
                value={ref}
                onChange={(e) => base(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && ref.trim()) {
                    setOptionsOpen(false);
                    setEntity(
                      "diff:" +
                        (ref.includes("..") ? "range:" : refType + ":") +
                        ref.trim(),
                    );
                  }
                }}
              />
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={settings.collapseUnchanged}
                  onCheckedChange={(checked) =>
                    void useSettingsStore
                      .getState()
                      .updateSettings({ collapseUnchanged: checked === true })
                  }
                />{msg("Collapse unchanged")}</label>
            </PopoverContent>
          </Popover>
        </div>
      </header>
      {(error || files.error) && (
        <p role="alert">{error || files.error?.message}</p>
      )}
      <div className="combined-body">
        {tree && (
          <>
            <div className="diff-tree" ref={nav} style={{ width }}>
              <div
                style={{
                  height: treeList.getTotalSize(),
                  position: "relative",
                }}
              >
                {treeList.getVirtualItems().map((v) => {
                  const r = rows[v.index];
                  return (
                    <button
                      key={r.path}
                      style={{ top: v.start, paddingLeft: r.depth * 12 + 8 }}
                      onClick={() =>
                        r.folder
                          ? folders(toggle(closed, r.path))
                          : jump(
                              files.data!.findIndex((f) => f.path === r.path),
                            )
                      }
                    >
                      {r.folder ? (closed.has(r.path) ? "▸ " : "▾ ") : ""}
                      {r.path.split("/").pop()}
                    </button>
                  );
                })}
              </div>
            </div>
            <div
              className="diff-divider"
              tabIndex={0}
              role="separator"
              aria-label={msg("File tree width")}
              aria-orientation="vertical"
              aria-valuenow={width}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight")
                  setWidth(
                    width +
                      (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 30 : 8),
                  );
              }}
              onPointerDown={(e) =>
                e.currentTarget.setPointerCapture(e.pointerId)
              }
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  setWidth(
                    e.clientX - nav.current!.getBoundingClientRect().left,
                  );
              }}
            />
          </>
        )}
        <div
          className="diff-scroll"
          ref={host}
          onScroll={(e) => {
            scrollMemory.current = e.currentTarget.scrollTop;
            remembered.set(tab.id, { scroll: scrollMemory.current, collapsed });
          }}
        >
          <div
            style={{ position: "relative", height: sections.getTotalSize() }}
          >
            {sections.getVirtualItems().map((v) => {
              const f = files.data![v.index];
              return (
                <div
                  key={f.path}
                  data-index={v.index}
                  ref={sections.measureElement}
                  style={{
                    position: "absolute",
                    width: "100%",
                    transform: "translateY(" + v.start + "px)",
                  }}
                >
                  <Section
                    tabId={tab.id}
                    ws={ws}
                    repo={repo}
                    entity={entity}
                    file={f}
                    split={split}
                    whitespace={whitespace}
                    notes={(notes.data || []).filter((n) => n.path === f.path)}
                    visible={live.has(v.index)}
                    collapsed={collapsed.has(f.path)}
                    toggle={() => {
                      const next = toggle(collapsed, f.path);
                      collapse(next);
                      remembered.set(tab.id, {
                        scroll: scrollMemory.current,
                        collapsed: next,
                      });
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
