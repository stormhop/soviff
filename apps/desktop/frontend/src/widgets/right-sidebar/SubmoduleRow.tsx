import { RefreshButton } from "@/components/ui/refresh-icon";
import { msg } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, FolderGit2, GitCompare, Minus, Plus } from "lucide-react";
import { api } from "../../shared/api/client";
import { invalidateRepoQueries, type GitFile } from "../../shared/api/query-client";
import { stageOrUnstageFile } from "../../features/git-index/model/git-index";
import { fileDiffEntity } from "../diff/file-diff-entity";
import { ChangedFileMenu } from "./ChangedFileMenu";
import { ChangeFileIcon } from "./ChangeFileIcon";
import { openSidebarTab } from "./tabs";
import { usePanelMemory } from "./usePanelMemory";

export function SubmoduleRow({
  ws,
  repo,
  file,
  tree,
  staged,
  busy,
  onStage,
  onReveal,
  onError,
}: {
  ws: string;
  repo: string;
  file: GitFile;
  tree: boolean;
  staged: boolean;
  busy: boolean;
  onStage: () => void;
  onReveal: (path: string) => void;
  onError: (error: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const qc = useQueryClient();
  const area = staged ? "staged" : "unstaged";
  const [saved, remember] = usePanelMemory<string>("submodule", ws + ":" + area + ":" + file.path, "");
  const expanded = saved === "expanded";
  const parentScope = "diff:" + area;
  const nestedRepo = repo + "/" + file.path;
  const rows = useQuery({
    queryKey: ["scm", ws, "submodule", file.path, area],
    queryFn: ({ signal }) =>
      api<(GitFile & { scope: string })[]>(
        "git/submodule-changes",
        { workspaceId: ws, path: file.path, mode: area },
        signal,
      ),
    enabled: expanded,
    refetchInterval: expanded ? 5000 : false,
  });
  const fail = (error: unknown) => onError(error instanceof Error ? error.message : String(error));
  async function changeIndex(child: GitFile & { scope: string }) {
    setPending(true);
    try {
      await stageOrUnstageFile({
        repo: nestedRepo,
        path: child.path,
        unstage: child.scope === "diff:staged",
      });
      void invalidateRepoQueries(nestedRepo);
      void invalidateRepoQueries(repo);
      await qc.invalidateQueries({ queryKey: ["scm", ws] });
      await qc.invalidateQueries({ queryKey: ["combined-diff", ws] });
    } catch (error) {
      fail(error);
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <div className="rs-row scm-folder" data-file={file.path}>
        <button
          className="scm-folder-toggle"
          aria-label={file.path}
          aria-expanded={expanded}
          onClick={() => remember(expanded ? "" : "expanded")}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
          <FolderGit2 />
          <span>{tree ? file.path.slice(file.path.lastIndexOf("/") + 1) : file.path}</span>
        </button>
        <span className="rs-st">{file.status}</span>
        <span className="rs-actions">
          <button
            aria-label={msg("View submodule commit ") + file.path}
            onClick={() =>
              void openSidebarTab(ws, "diff", fileDiffEntity(parentScope, file.path), file.path).catch(fail)
            }
          >
            <GitCompare />
          </button>
          <button disabled={busy} aria-label={(staged ? msg("Unstage ") : msg("Stage ")) + file.path} onClick={onStage}>
            {staged ? <Minus /> : <Plus />}
          </button>
        </span>
      </div>
      {expanded && (
        <div className="pl-3" aria-label={msg("Changes in ") + file.path} aria-busy={rows.isLoading}>
          {rows.error && (
            <RefreshButton variant="ghost" size="xs" className="rs-btn" pending={rows.isFetching} onRefresh={() => rows.refetch()}>
              {rows.error.message}{msg(" · Retry")}</RefreshButton>
          )}
          {rows.data?.length === 0 && <span className="rs-dim">{msg("No file changes in this submodule.")}</span>}
          {rows.data?.map((child) => {
            const path = file.path + "/" + child.path,
              scope = "diff:submodule:" + encodeURIComponent(file.path) + ":" + child.scope;
            const open = (preview: boolean, side = false) =>
              void openSidebarTab(
                ws,
                "diff",
                fileDiffEntity(scope, path),
                child.path.split("/").at(-1)!,
                preview && !side,
                side,
                undefined,
                side,
              ).catch(fail);
            return (
              <ChangedFileMenu
                key={child.scope + ":" + path}
                workspaceId={ws}
                repo={repo}
                path={path}
                deleted={child.status === "D" || !!child.submodule}
                onReveal={onReveal}
                onView={() => open(false)}
                onError={onError}
              >
                <div className="rs-row scm-file" data-file={path}>
                  <ChangeFileIcon path={child.path} status={child.status} tree={tree} />
                  <button
                    className="rs-path"
                    aria-label={path}
                    onClick={(e) => {
                      if (e.detail < 2) open(true, e.altKey || e.shiftKey || e.ctrlKey || e.metaKey);
                    }}
                    onDoubleClick={() => open(false)}
                  >
                    {child.path}
                  </button>
                  {(child.added || child.deleted) && (
                    <span className="rs-num">
                      {!!child.added && <span className="add">+{child.added}</span>}
                      {!!child.deleted && <span className="del">−{child.deleted}</span>}
                    </span>
                  )}
                  <span className="rs-st">{child.status === "?" ? msg("U") : child.status}</span>
                  {!child.scope.startsWith("diff:range:") && (
                    <span className="rs-actions">
                      <button
                        disabled={pending || busy}
                        aria-label={(child.scope === "diff:staged" ? msg("Unstage ") : msg("Stage ")) + path}
                        onClick={() => void changeIndex(child)}
                      >
                        {child.scope === "diff:staged" ? <Minus /> : <Plus />}
                      </button>
                    </span>
                  )}
                </div>
              </ChangedFileMenu>
            );
          })}
        </div>
      )}
    </div>
  );
}
