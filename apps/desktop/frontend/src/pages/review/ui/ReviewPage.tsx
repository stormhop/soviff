import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useMemo } from "react";
import { invalidateRepoQueries, useDiffQuery } from "../../../shared/api/query-client";
import { runCommand } from "../../../shared/commands";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  computeFileStats,
  isFileViewed,
  useReviewStore,
} from "../../../entities/diff/model/review-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  navigateReview,
  sendReviewComments,
  copyReviewFeedback,
} from "../../../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import type { ShellColumn } from "../../../shared/ui/AppShell";
import { useReviewColumns } from "./ReviewScreen";

export function useReviewPageColumns(): ShellColumn[] {
  const active = useRouterStore((s) => s.route.screen === "review");
  const taskSourceRepo = useWorkspaceStore((s) => s.taskSourceRepo);
  const setToast = useWorkspaceStore((s) => s.setToast);
  const setRevisionsOpen = useWorkspaceStore((s) => s.setRevisionsOpen);
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const query = useReviewStore((s) => s.query);
  const snapshot = useReviewStore((s) => s.snapshot);
  const selected = useReviewStore((s) => s.selected);
  const diff = useReviewStore((s) => s.diff);
  const notes = useReviewStore((s) => s.notes);
  const filter = useReviewStore((s) => s.filter);
  const anchor = useReviewStore((s) => s.anchor);
  const draft = useReviewStore((s) => s.draft);
  const lineEdit = useReviewStore((s) => s.lineEdit);
  const checkedHashes = useReviewStore((s) => s.checkedHashes);
  const setFilter = useReviewStore((s) => s.setFilter);
  const setSelected = useReviewStore((s) => s.setSelected);
  const setDraft = useReviewStore((s) => s.setDraft);
  const setAnchor = useReviewStore((s) => s.setAnchor);
  const setLineEdit = useReviewStore((s) => s.setLineEdit);
  const setError = useReviewStore((s) => s.setError);
  const startComment = useReviewStore((s) => s.startComment);
  const addComment = useReviewStore((s) => s.addComment);
  const toggleResolveComment = useReviewStore((s) => s.toggleResolveComment);
  const deleteComment = useReviewStore((s) => s.deleteComment);
  const markViewed = useReviewStore((s) => s.markViewed);

  const diffQuery = useDiffQuery(query, selected, active);
  const diffBusy = Boolean(selected && diffQuery.isFetching && !diff);

  const files = useMemo(
    () =>
      snapshot?.files.filter((f) =>
        [f.path, f.previousPath || ""].some((p) =>
          p.toLowerCase().includes(filter.toLowerCase()),
        ),
      ) || [],
    [snapshot?.files, filter],
  );

  const fileStats = useMemo(
    () => computeFileStats(snapshot, selected, diff),
    [snapshot, selected, diff],
  );

  const comments = useMemo(
    () => notes.comments.filter((c) => c.path === selected),
    [notes.comments, selected],
  );
  const activeComments = useMemo(
    () => notes.comments.filter((c) => !c.resolved),
    [notes.comments],
  );
  const checkViewed = (filePath: string) => isFileViewed(notes, checkedHashes, filePath);
  const viewedCount = snapshot?.files.filter((f) => checkViewed(f.path)).length || 0;

  return useReviewColumns({
    active,
    snapshot,
    query,
    taskSourceRepo,
    files,
    fileStats,
    selected,
    diff,
    diffBusy,
    filter,
    layout: settings.reviewLayout,
    wrapLines: settings.wrapLines,
    pushAfterDefault: settings.pushAfter,
    collapseViewed: settings.collapseViewed,
    notes,
    comments,
    activeComments,
    viewedCount,
    anchor,
    draft,
    lineEdit,
    isViewed: checkViewed,
    onBack: () => useRouterStore.getState().navigate({ screen: "agent", threadId: useThreadsStore.getState().activeThreadId || undefined }),
    onRefresh: () => void runCommand("refresh"),
    onChangeMode: (mode) => {
      if (mode === "commit") {
        setError("");
        setRevisionsOpen(true);
        return;
      }
      const base =
        mode === "branch"
          ? snapshot?.branches.find((b) => b === "main" || b === "master") ||
            snapshot?.branches[0] ||
            "HEAD"
          : "";
      navigateReview({ repo: query.repo, mode, base }, undefined, taskSourceRepo);
    },
    onOpenRevisions: () => {
      setError("");
      setRevisionsOpen(true);
    },
    onChangeFilter: setFilter,
    onSelectFile: (path) => { setSelected(path); const router = useRouterStore.getState(); if (router.route.screen === "review") router.navigate({...router.route, path}, {replace:true}); },
    onSetLayout: (reviewLayout) => void updateSettings({ reviewLayout }),
    onToggleWrap: () => void updateSettings({ wrapLines: !settings.wrapLines }),
    onMarkViewed: () => markViewed(),
    onStartComment: startComment,
    onChangeDraft: setDraft,
    onCancelAnchor: () => setAnchor(null),
    onAddComment: addComment,
    onToggleResolve: toggleResolveComment,
    onDeleteComment: deleteComment,
    onCopyFeedback: () => void copyReviewFeedback(),
    onAskAgent: () => void sendReviewComments(),
    onSetLineEdit: setLineEdit,
    onLineEditSaved: (msg) => {
      setToast(msg);
      invalidateRepoQueries(query.repo);
    },
    onToast: setToast,
    onGitMutation: () => invalidateRepoQueries(query.repo),
  });
}
