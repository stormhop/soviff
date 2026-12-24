import { createChat } from "../../entities/session/model/create-chat";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { SelectField } from "@/components/ui/select";
import { apply } from "../../entities/workspace-layout/model/tabs-store";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { defaultRangeExtractor, elementScroll, useVirtualizer, type Range, type VirtualItem } from "@tanstack/react-virtual";
import {
  measureVisible,
  holdsPosition,
} from "@/lib/virtual-list";
import { useGitStateQuery } from "../../shared/api/query-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../shared/ui/popover";
import { Settings2, WrapText, Space } from "lucide-react";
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
import { createNoteDrafts } from "./use-diff-notes";
import { Section } from "./Section";
import { sectionQueue } from "./section-queue";
import { useSectionNotes } from "./use-section-notes";
import { dirtyTabPaths, useDirty } from "../editor/buffers";
import { editorTypography } from "../editor/typography";
import { fileDiffScopeLabel } from "./file-diff-entity";
import { diffFilesQuery } from "./file-section-query";
import { formatNotes, type Note } from "./review";
import { useRegisterCombinedNavigation } from "./combined-navigation";
import "../editor/editor.css";
import "./diff.css";
const noNotes: Note[] = [];
function nearbyFiles(range: Range) {
  const overscan = Math.max(2, Math.min(5, range.endIndex - range.startIndex));
  return defaultRangeExtractor({ ...range, overscan });
}
type DiffPosition = {
  entity: string;
  scroll: number;
  collapsed: Set<string>;
  loaded: Set<string>;
  sizes: VirtualItem[];
  key?: VirtualItem["key"];
  offset: number;
};
const remembered = new Map<string, DiffPosition>();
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
  const saved = useRef(remembered.get(tab.id));
  const initial = saved.current?.entity === entity ? saved.current : undefined;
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
    [compactSplit, setCompactSplit] = useState<boolean>(),
    [compact, setCompact] = useState(false),
    [collapsed, collapse] = useState(() => initial?.collapsed ?? new Set<string>()),
    [loaded, setLoaded] = useState(() => initial?.loaded ?? new Set<string>()),
    [error, fail] = useState(""),
    [sending, sendBusy] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const qc = useQueryClient(),
    settings = useSettingsStore((s) => s.settings);
  const whitespace = settings.diffShowWhitespace;
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = container.current!;
    const measure = () => setCompact(node.clientWidth <= 640);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const split = compact && compactSplit !== undefined ? compactSplit : settings.gitFileDiffLayout === "split";
  const files = useQuery(diffFilesQuery(ws, entity));
  const mutable = ["diff:working", "diff:staged", "diff:unstaged"].includes(entity);
  const git = useGitStateQuery(repo, mutable);
  const { notesByPath, openNotes } = useSectionNotes(ws, entity, files.data);
  const fileIndices = useMemo(
    () => new Map(files.data?.map((file, index) => [file.path, index])),
    [files.data],
  );
  const drafts = useMemo(createNoteDrafts, [ws, entity]);
  const queue = useMemo(() => sectionQueue(3), []);
  const fittedFiles = useMemo(() => new WeakSet<FileEntry>(), [
    split,
    settings.collapseUnchanged,
    settings.wrapLines,
    settings.codeFontSize,
    settings.editorFont,
    settings.terminalFont,
  ]);
  const sectionKey = useCallback((index: number) => {
    const path = files.data![index].path;
    return (collapsed.has(path) ? "closed:" : "open:") + path;
  }, [files.data, collapsed]);
  const { lineHeight } = editorTypography(settings, "diff");
  const scrollMemory = useRef(initial?.scroll ?? 0);
  const fileState = useRef({ collapsed, loaded });
  fileState.current = { collapsed, loaded };
  const sections = useVirtualizer({
    initialMeasurementsCache: initial?.sizes,
    initialOffset: initial?.scroll ?? 0,
    anchorTo: scrollMemory.current > 0 ? "end" : "start",
    useAnimationFrameWithResizeObserver: true,
    scrollToFn: (offset, options, list) => {
      const top = options.adjustments && list.scrollElement ? list.scrollElement.scrollTop : offset;
      elementScroll(top, options, list);
    },
    count: files.data?.length || 0,
    getScrollElement: () => host.current,
    estimateSize: (i) => {
      const file = files.data![i];
      if (collapsed.has(file.path)) return 30;
      const changes = (file.added ?? 0) + (file.deleted ?? 0);
      if (changes > 3000) return 60;
      return 30 + Math.max(60, Math.min(4000, (changes + 8) * lineHeight + 18));
    },
    measureElement: measureVisible,
    rangeExtractor: nearbyFiles,
    getItemKey: sectionKey,
  });
  sections.shouldAdjustScrollPositionOnItemSizeChange = (item, delta, list) =>
    item.end <= (list.scrollElement?.scrollTop ?? 0) || holdsPosition(item, delta, list);
  const [currentPath, setCurrentPath] = useState<string>();
  const reveal = useCallback((path: string) => {
    const index = fileIndices.get(path);
    if (index === undefined) return false;
    setCurrentPath(path);
    collapse((current) => {
      if (!current.has(path)) return current;
      const next = new Set(current);
      next.delete(path);
      return next;
    });
    sections.scrollToIndex(index, { align: "start" });
    return true;
  }, [sections, fileIndices]);
  const items = sections.getVirtualItems();
  const first = sections.range?.startIndex ?? 0;
  const last = sections.range?.endIndex ?? 0;
  const top = items.find((item) => item.index === first)?.start ?? 0;
  useEffect(() => {
    if (sections.isScrolling) return;
    const atEnd = last === fileIndices.size - 1 && sections.isAtEnd();
    setCurrentPath((path) => {
      const index = path ? fileIndices.get(path) : undefined;
      if (atEnd && index !== undefined && index >= first && index <= last) return path;
      return files.data?.[first]?.path;
    });
  }, [files.data, fileIndices, first, last, sections, sections.isScrolling]);
  useRegisterCombinedNavigation(tab.id, reveal, currentPath);
  useLayoutEffect(() => {
    if (!files.data?.length) return;
    if (tab.location?.diffPath && reveal(tab.location.diffPath)) return;
    if (host.current && initial?.scroll) {
      const row = sections.measurementsCache.find((item) => item.key === initial.key);
      host.current.scrollTop = row ? row.start + initial.offset : initial.scroll;
    }
  }, [!!files.data, tab.entityId, tab.location?.diffPath]);
  useLayoutEffect(() => () => {
    const scroll = scrollMemory.current;
    const row = sections.getVirtualItemForOffset(scroll);
    remembered.delete(tab.id);
    remembered.set(tab.id, {
      entity,
      ...fileState.current,
      scroll,
      sizes: sections.takeSnapshot(),
      key: row?.key,
      offset: scroll - (row?.start ?? 0),
    });
    if (remembered.size > 24) remembered.delete(remembered.keys().next().value!);
  }, [tab.id, entity, sections]);
  function toggle(set: Set<string>, key: string) {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  }
  const toggleSection = useCallback((path: string) => {
    collapse((current) => toggle(current, path));
  }, []);
  const loadSection = useCallback((path: string) => {
    setLoaded((current) => new Set(current).add(entity + "\0" + path));
  }, [entity]);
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
      let projectPath = useThreadsStore.getState().threadsById[target]?.repo;
      if (target.startsWith("new:")) {
        const t = await createChat({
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
  return (
    <section className="combined-diff" ref={container}>
      <header className="combined-toolbar flex shrink-0 items-center justify-between gap-3 border-b border-border bg-background/50 px-3 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {files.data
              ? msg("{{count}} changed files", { count: files.data.length, defaultValue_one: "{{count}} changed file" })
              : <span className="loading-cue">{msg("Loading…")}</span>}
          </span>
          {openNotes > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="send-notes-sm" aria-label={msg("Send notes to")} disabled={sending}>{msg("Send ")}{openNotes}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-[220px]">
                <ThreadTargets workspaceId={ws} send={send} />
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
              else void useSettingsStore.getState().updateSettings({ gitFileDiffLayout: split ? "unified" : "split" });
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
      <div
        className="diff-scroll"
        ref={host}
        onScroll={(e) => {
          scrollMemory.current = e.currentTarget.scrollTop;
        }}
      >
        <div
          style={{ position: "relative", height: sections.getTotalSize(), paddingTop: Math.max(0, top), overflow: "clip" }}
        >
          {items.map((v) => {
            const f = files.data![v.index];
            return (
              <div
                key={entity + ':' + f.path}
                data-index={v.index}
                ref={sections.measureElement}
                style={{
                  position: v.index < first ? "absolute" : "relative",
                  width: "100%",
                  top: v.index < first ? v.start : undefined,
                  "--diff-body-height": Math.max(60, v.size - 30) + "px",
                } as React.CSSProperties}
              >
                <Section
                  tabId={tab.id}
                  ws={ws}
                  repo={repo}
                  entity={entity}
                  file={f}
                  split={split}
                  whitespace={whitespace}
                  git={mutable ? git.data : undefined}
                  drafts={drafts}
                  notes={notesByPath.get(f.path) ?? noNotes}
                  visible={v.index >= first && v.index <= last}
                  nearby={v.index >= first - 1 && v.index <= last + 1}
                  first={v.index === first}
                  scrolling={sections.isScrolling}
                  queue={queue}
                  fittedFiles={fittedFiles}
                  collapsed={collapsed.has(f.path)}
                  force={loaded.has(entity + "\0" + f.path)}
                  load={loadSection}
                  toggle={toggleSection}
                />
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function ThreadTargets({ workspaceId, send }: { workspaceId: string; send: (id: string) => void }) {
  const threads = useThreadsStore((s) => s.threadsById);
  return Object.values(threads).filter((t) => t.workspaceId === workspaceId && !t.archived).map((t) => (
    <DropdownMenuItem key={t.id} onSelect={() => void send(t.id)}>{t.title}</DropdownMenuItem>
  ));
}
