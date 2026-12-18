import { create } from "zustand";

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {}
}

const wideWorkspace = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(min-width: 1080px)")
  : null;

function readInitialDockOpen(): boolean {
  const stored = readStorage("split-diff-open");
  return stored === null ? wideWorkspace?.matches ?? true : stored === "true";
}

const compactReview = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(max-width: 1023px)")
  : null;

function readStatusBar() {
  return readStorage("soviff-status-bar-hidden") === "true" ? "hidden" as const : "pinned" as const;
}

function commitPanelKey() {
  return compactReview?.matches ? "hk-rv-commit-compact" : "hk-rv-commit";
}

function readCommitPanel() {
  const saved = readStorage(commitPanelKey());
  return saved === null ? !compactReview?.matches : saved === "true";
}

type WorkspaceState = {
  initializing: boolean;
  recent: string[];
  activeRepo: string;
  taskSourceRepo: string;
  sourceBranch: string;
  sidebarOpen: boolean;
  sidebarWidth: number;
  statusBar: "hidden" | "pinned";
  setStatusBar: (mode: WorkspaceState["statusBar"]) => void;
  workspaceBoardOpen: boolean;
  scratchpadOpen: boolean;
  scratchpadWidth: number;
  dockOpen: boolean;
  dockWidth: number;
  treeWidth: number;
  commitOpen: boolean;
  turnDiffSummaryHidden: boolean;
  paletteOpen: boolean;
  revisionsOpen: boolean;
  toast: string;
  undoToasts: import("../../../shared/ui/ToastNotifications").ToastItem[];
  addUndoToast: (item: import("../../../shared/ui/ToastNotifications").ToastItem) => void;
  dismissUndoToast: (id: string) => void;
  welcomePath: string;
  initFolder: string;
  welcomeBusy: boolean;
  welcomeError: string;
  creatingDefaultChat: string[];
  setCreatingDefaultChat: (workspaceId: string, creating: boolean) => void;
  setInitializing: (v: boolean) => void;
  setRecent: (list: string[]) => void;
  rememberRepo: (repo: string) => void;
  setActiveRepo: (repo: string) => void;
  setTaskSourceRepo: (repo: string) => void;
  setSourceBranch: (branch: string) => void;
  setSidebarOpen: (v: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (w: number) => void;
  setWorkspaceBoardOpen: (open: boolean) => void;
  setScratchpadOpen: (open: boolean) => void;
  toggleScratchpad: () => void;
  setScratchpadWidth: (w: number) => void;
  setDockOpen: (v: boolean) => void;
  toggleDock: () => void;
  setDockWidth: (w: number) => void;
  setTreeWidth: (w: number) => void;
  setCommitOpen: (v: boolean) => void;
  toggleCommitOpen: () => void;
  setTurnDiffSummaryHidden: (v: boolean) => void;
  setPaletteOpen: (v: boolean) => void;
  togglePalette: () => void;
  setRevisionsOpen: (v: boolean) => void;
  setToast: (msg: string) => void;
  setWelcomePath: (path: string) => void;
  setInitFolder: (folder: string) => void;
  setWelcomeBusy: (busy: boolean) => void;
  setWelcomeError: (err: string) => void;
};

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  initializing: true,
  recent: [],
  activeRepo: "",
  taskSourceRepo: "",
  sourceBranch: "",
  sidebarOpen: readStorage("hk-sidebar") !== "false",
  sidebarWidth: Number(readStorage("hk-sidebar-w")) || 272,
  statusBar: readStatusBar(),
  setStatusBar: (statusBar) => {
    writeStorage("soviff-status-bar-hidden", String(statusBar === "hidden"));
    set({ statusBar });
  },
  workspaceBoardOpen: false,
  scratchpadOpen: false,
  scratchpadWidth: Number(readStorage("soviff-scratchpad-w")) || 640,
  dockOpen: readInitialDockOpen(),
  dockWidth: Number(readStorage("hk-dock-w")) || 286,
  treeWidth: Number(readStorage("hk-tree-w")) || 280,
  commitOpen: readCommitPanel(),
  turnDiffSummaryHidden: readStorage("hk-hide-turn-diff") === "true",
  paletteOpen: false,
  revisionsOpen: false,
  toast: "",
  undoToasts: [],
  addUndoToast: (item) => set((state) => ({ undoToasts: [...state.undoToasts, item] })),
  dismissUndoToast: (id) => set((state) => ({ undoToasts: state.undoToasts.filter((item) => item.id !== id) })),
  welcomePath: "",
  initFolder: "",
  welcomeBusy: false,
  welcomeError: "",
  creatingDefaultChat: [],
  setCreatingDefaultChat: (workspaceId, creating) =>
    set((state) => ({
      creatingDefaultChat: creating
        ? [...state.creatingDefaultChat.filter((id) => id !== workspaceId), workspaceId]
        : state.creatingDefaultChat.filter((id) => id !== workspaceId),
    })),
  setInitializing: (initializing) => set({ initializing }),
  setRecent: (recent) => set({ recent }),
  rememberRepo: (repo) =>
    set((state) => ({
      recent: repo ? [repo, ...state.recent.filter((p) => p !== repo)].slice(0, 8) : state.recent,
    })),
  setActiveRepo: (activeRepo) => set({ activeRepo }),
  setTaskSourceRepo: (taskSourceRepo) => set({ taskSourceRepo }),
  setSourceBranch: (sourceBranch) => set({ sourceBranch }),
  setSidebarOpen: (sidebarOpen) => {
    writeStorage("hk-sidebar", String(sidebarOpen));
    set((state) => ({ sidebarOpen, workspaceBoardOpen: sidebarOpen && state.workspaceBoardOpen }));
  },
  toggleSidebar: () => get().setSidebarOpen(!get().sidebarOpen),
  setSidebarWidth: (sidebarWidth) => {
    writeStorage("hk-sidebar-w", String(sidebarWidth));
    set({ sidebarWidth });
  },
  setWorkspaceBoardOpen: (workspaceBoardOpen) => set({ workspaceBoardOpen }),
  setScratchpadOpen: (scratchpadOpen) => set({ scratchpadOpen }),
  toggleScratchpad: () => set((state) => ({ scratchpadOpen: !state.scratchpadOpen })),
  setScratchpadWidth: (scratchpadWidth) => {
    writeStorage("soviff-scratchpad-w", String(scratchpadWidth));
    set({ scratchpadWidth });
  },
  setDockOpen: (dockOpen) => {
    writeStorage("split-diff-open", String(dockOpen));
    set({ dockOpen });
  },
  toggleDock: () => {
    get().setDockOpen(!get().dockOpen);
  },
  setDockWidth: (dockWidth) => {
    writeStorage("hk-dock-w", String(dockWidth));
    set({ dockWidth });
  },
  setTreeWidth: (treeWidth) => {
    writeStorage("hk-tree-w", String(treeWidth));
    set({ treeWidth });
  },
  setCommitOpen: (commitOpen) => {
    writeStorage(commitPanelKey(), String(commitOpen));
    set({ commitOpen });
  },
  toggleCommitOpen: () => {
    const next = !get().commitOpen;
    writeStorage(commitPanelKey(), String(next));
    set({ commitOpen: next });
  },
  setTurnDiffSummaryHidden: (turnDiffSummaryHidden) => {
    writeStorage("hk-hide-turn-diff", String(turnDiffSummaryHidden));
    set({ turnDiffSummaryHidden });
  },
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  togglePalette: () => set((state) => ({ paletteOpen: !state.paletteOpen })),
  setRevisionsOpen: (revisionsOpen) => set({ revisionsOpen }),
  setToast: (toast) => set({ toast }),
  setWelcomePath: (welcomePath) => set({ welcomePath }),
  setInitFolder: (initFolder) => set({ initFolder }),
  setWelcomeBusy: (welcomeBusy) => set({ welcomeBusy }),
  setWelcomeError: (welcomeError) => set({ welcomeError }),
}));

compactReview?.addEventListener("change", () => {
  useWorkspaceStore.setState({ commitOpen: readCommitPanel() });
});

wideWorkspace?.addEventListener("change", (event) => {
  if (readStorage("split-diff-open") === null) useWorkspaceStore.setState({ dockOpen: event.matches });
});

export function selectProjects(state: Pick<WorkspaceState, "activeRepo" | "recent">): string[] {
  const list: string[] = [];
  if (state.activeRepo) list.push(state.activeRepo);
  for (const r of state.recent) {
    if (r && !list.includes(r)) list.push(r);
  }
  return list;
}
