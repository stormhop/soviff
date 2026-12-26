import { lazy, Suspense, useState } from "react";
import { Plus } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useTaskWorkspaces } from "../use-task-workspaces";
import { Button } from "../../../shared/ui/button";
import { reviewWords } from "./words";
import { RepositoryPicker } from "../jira/RepositoryPicker";

const CreateReview = lazy(() => import("../CreateReview"));

export function NewMergeRequest({ provider, projectIds, accountId }: { provider: string; projectIds: string[]; accountId: string }) {
  const words = reviewWords(provider);
  const [picked, pick] = useState("");
  const projects = useProjectsStore((s) => s.byId);
  const workspaces = useTaskWorkspaces();
  const available = new Set(projectIds);
  const choices = workspaces
    .filter(
      (ws) =>
        available.has(ws.projectId) &&
        !projects[ws.projectId].pathUnavailable &&
        ws.kind !== "folder" &&
        ws.branch &&
        !ws.pathUnavailable,
    )
    .sort((a, b) => Number(a.isMain) - Number(b.isMain) || b.lastActivityAt.localeCompare(a.lastActivityAt))
    .map((ws) => ({ id: ws.id, name: projects[ws.projectId].displayName, branch: ws.branch, chat: false }));
  if (!choices.length) return null;
  const selected = choices.find((row) => row.id === picked);
  return (
    <>
      <RepositoryPicker
        items={choices}
        value={picked}
        onChange={pick}
        trigger={
          <Button size="toolbar" aria-label={words.create}>
            <Plus />
            {words.createShort}
          </Button>
        }
      />
      {selected && (
        <Suspense fallback={null}>
          <CreateReview
            id={selected.id}
            key={selected.id}
            kind={provider === "GitHub" ? "PR" : "MR"}
            close={() => pick("")}
            account={{ siteId: accountId, project: selected.name }}
          />
        </Suspense>
      )}
    </>
  );
}
