import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useEffect, useMemo, useState } from "react";
import { commandRegistry, readCommandContext } from "../../../shared/commands";
import { useNavigationPalette } from "../../../shared/commands/navigation-palette";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { formatKeys } from "../../../app/platform";
import { JumpPalette, initialScope } from "../../jump-palette/JumpPalette";
import {
  catalog,
  activateTarget,
  preloadJump,
  recordWorkspaceFocus,
} from "../../jump-palette/catalog";
import { recentTargets } from "../../jump-palette/ranking";
import { QuickOpen, useCurrentWorkspace } from "../../quick-open/QuickOpen";
import { PaletteSurface } from "./PaletteSurface";

function Commands({ close }: { close: () => void }) {
  const language = useLanguage();
  const [query, change] = useState("");
  const commands = useMemo(
    () =>
      commandRegistry.getPaletteCommands({
        ...readCommandContext(),
        dialogOpen: false,
      }),
    [language],
  );
  const filtered = commands.filter((c) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => (c.title + " " + c.group).toLowerCase().includes(word)),
  );
  const groups = [...new Set(filtered.map((command) => command.group))];
  const rows = groups.flatMap((group) =>
    filtered
      .filter((command) => command.group === group)
      .map((c, index) => ({
        id: c.id,
        title: c.title,
        heading: index === 0 ? group : undefined,
        hint: c.keys ? formatKeys(c.keys) : "",
        run: c.run,
      })),
  );
  return (
    <PaletteSurface
      kind="commands"
      title={msg("Command palette")}
      query={query}
      change={change}
      close={close}
      rows={rows}
      message={!rows.length ? msg("No matching commands.") : ""}
    />
  );
}

export function CommandPalette() {
  const commands = useWorkspaceStore((s) => s.paletteOpen),
    mode = useNavigationPalette((s) => s.mode);
  const workspace = useCurrentWorkspace();
  const [indexed, setIndexed] = useState<string[]>([]);
  if (workspace && indexed[0] !== workspace)
    setIndexed([
      workspace,
      ...indexed.filter((id) => id !== workspace).slice(0, 1),
    ]);
  const projects = useProjectsStore((s) => s.byId);
  useEffect(() => {
    const store = useThreadsStore.getState();
    for (const p of Object.values(projects)) {
      if (!p.hiddenAt && !store.loadedRepos[p.path])
        void store
          .loadRepoThreads(p.path)
          .catch((e) => useWorkspaceStore.getState().setToast(String(e)));
    }
  }, [projects]);
  useEffect(() => {
    if (workspace) recordWorkspaceFocus(workspace);
  }, [workspace]);
  useEffect(() => {
    function warm() {
      void preloadJump();
    }
    function digit(e: Event) {
      if (useNavigationPalette.getState().mode === "jump") return;
      const scope = initialScope();
      const row = recentTargets(
        catalog().filter((t) => !scope || scope.includes(t.project ?? "")),
      )[(e as CustomEvent<number>).detail - 1];
      if (row)
        void activateTarget(row).catch((e) =>
          useWorkspaceStore.getState().setToast(String(e)),
        );
    }
    warm();
    window.addEventListener("focus", warm);
    window.addEventListener("pointerover", warm, { once: true });
    window.addEventListener("jump-digit", digit);
    return () => {
      window.removeEventListener("focus", warm);
      window.removeEventListener("pointerover", warm);
      window.removeEventListener("jump-digit", digit);
    };
  }, []);
  const close = () => {
    useWorkspaceStore.getState().setPaletteOpen(false);
    useNavigationPalette.setState({ mode: null });
  };
  return (
    <>
      {commands && <Commands close={close} />}
      {mode === "jump" && <JumpPalette close={close} />}
      {indexed.map((id) => (
        <QuickOpen
          key={id}
          workspace={id}
          active={id === workspace}
          open={mode === "quick" && id === workspace}
          close={close}
        />
      ))}
    </>
  );
}
