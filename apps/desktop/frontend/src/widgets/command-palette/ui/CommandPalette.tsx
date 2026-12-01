import { useEffect, useMemo, useRef, useState } from "react";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { commandRegistry, readCommandContext } from "../../../shared/commands";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  mapSessionStatus,
  projectNameFromPath,
  providerBadgeMeta,
  type ProviderBrand,
} from "../../../entities/session/model/types";
import { selectSessionsByRepo, useThreadsStore } from "../../../entities/session/model/threads-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { openProject, selectThread } from "../../../entities/workspace/model/workspace-actions";
import { selectProjects, useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import { Icon, type IconName } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { ProviderBadge, StatusDot, type ThreadStatus } from "../../../shared/ui/Primitives";

export type PaletteCommand = {
  id: string;
  group: string;
  title: string;
  sub?: string;
  icon?: IconName;
  dot?: ThreadStatus;
  badge?: { brand: ProviderBrand; mono: string; tint: string };
  keys?: string[];
  run: () => void;
};

export function CommandPalette() {
  const open = useWorkspaceStore((s) => s.paletteOpen);
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const recent = useWorkspaceStore((s) => s.recent);
  const setToast = useWorkspaceStore((s) => s.setToast);
  const screen = useRouterStore((s) => s.route.screen);
  const themeMode = useSettingsStore((s) => s.settings.themeMode);
  const systemLight = useSettingsStore((s) => s.systemLight);
  const threadsById = useThreadsStore((s) => s.threadsById);
  const threadIdsByRepo = useThreadsStore((s) => s.threadIdsByRepo);
  const { data: providers = [] } = useProvidersQuery();

  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const onClose = () => setPaletteOpen(false);

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const projects = useMemo(() => selectProjects({ activeRepo, recent }), [activeRepo, recent]);
  const sessionsByRepo = useMemo(
    () => selectSessionsByRepo({ ...useThreadsStore.getState(), threadsById, threadIdsByRepo }),
    [threadsById, threadIdsByRepo],
  );

  const commands = useMemo<PaletteCommand[]>(() => {
    if (!open) return [];
    const ctx = readCommandContext();
    const list: PaletteCommand[] = commandRegistry.getPaletteCommands(ctx);

    for (const repoPath of projects) {
      list.push({
        id: `project:${repoPath}`,
        group: "Projects",
        icon: "folder",
        title: projectNameFromPath(repoPath),
        sub: repoPath,
        run: () => {
          useRouterStore.getState().navigate({ screen: "agent" });
          void openProject(repoPath);
        },
      });
    }

    for (const [repoPath, sessions] of Object.entries(sessionsByRepo)) {
      const projName = projectNameFromPath(repoPath);
      for (const s of sessions) {
        list.push({
          id: `thread:${s.id}`,
          group: "Threads",
          dot: mapSessionStatus(s.status),
          title: s.title || "Untitled thread",
          sub: projName,
          run: () => selectThread(repoPath, s.id),
        });
      }
    }

    for (const p of providers) {
      if (!p.ready) continue;
      const meta = providerBadgeMeta(p);
      list.push({
        id: `provider:${p.id}`,
        group: "Providers",
        badge: { brand: meta.brand, mono: meta.mono, tint: meta.tint },
        title: `Use ${p.name}`,
        sub: p.model || meta.kindLabel,
        run: () => {
          void useSettingsStore.getState().updateSettings({ provider: p.id });
          setToast("Provider switched");
        },
      });
    }

    return list;
  }, [open, screen, activeRepo, themeMode, systemLight, projects, sessionsByRepo, providers, setToast]);

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return commands.slice(0, 40);
    return commands
      .filter((c) => {
        const hay = `${c.title} ${c.group} ${c.sub || ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .slice(0, 40);
  }, [commands, query]);

  const safeIndex = Math.min(index, Math.max(0, filtered.length - 1));

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPaletteOpen(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === "Enter" && filtered[safeIndex]) {
        e.preventDefault();
        const cmd = filtered[safeIndex];
        setPaletteOpen(false);
        cmd.run();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, safeIndex, setPaletteOpen]);

  if (!open) return null;

  let lastGroup = "";

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div
        className="palette"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Command palette"
      >
        <div className="palette-input">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            placeholder="Search threads, projects, actions…"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        <div className="palette-list scroll">
          {filtered.length === 0 ? (
            <div className="faint palette-empty">
              No results
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const showGroup = cmd.group !== lastGroup;
              lastGroup = cmd.group;
              return (
                <div key={cmd.id}>
                  {showGroup && <div className="pop-title">{cmd.group}</div>}
                  <button
                    type="button"
                    className={`opt ${idx === safeIndex ? "kb" : ""}`}
                    onMouseEnter={() => setIndex(idx)}
                    onClick={() => {
                      onClose();
                      cmd.run();
                    }}
                  >
                    {cmd.dot ? (
                      <StatusDot status={cmd.dot} />
                    ) : cmd.badge ? (
                      <ProviderBadge
                        brand={cmd.badge.brand}
                        mono={cmd.badge.mono}
                        tint={cmd.badge.tint}
                      />
                    ) : cmd.icon ? (
                      <Icon name={cmd.icon} size={14} />
                    ) : null}
                    <span className="grow">
                      {cmd.title}
                      {cmd.sub && <span className="faint"> · {cmd.sub}</span>}
                    </span>
                    {cmd.keys && <Kbd keys={cmd.keys} />}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="palette-foot">
          <span>
            <Kbd keys={["up"]} /> <Kbd keys={["down"]} /> navigate
          </span>
          <span>
            <Kbd keys={["enter"]} /> run
          </span>
          <span>
            <Kbd keys={["esc"]} /> close
          </span>
        </div>
      </div>
    </div>
  );
}
