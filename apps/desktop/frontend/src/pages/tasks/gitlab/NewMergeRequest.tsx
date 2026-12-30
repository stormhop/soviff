import { lazy, Suspense, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { useTaskWorkspaces } from "../use-task-workspaces";
import { reviewWords } from "./words";

const CreateReview = lazy(() => import("../CreateReview"));

export function NewMergeRequest({ provider, projectIds }: { provider: string; projectIds: string[] }) {
  const words = reviewWords(provider);
  const [open, show] = useState<string[]>();
  const workspaces = useTaskWorkspaces();
  if (!projectIds.length) return null;
  const recent = (id: string) =>
    workspaces.reduce((latest, ws) => (ws.projectId === id && ws.lastActivityAt > latest ? ws.lastActivityAt : latest), "");
  return (
    <>
      <Button size="toolbar" aria-label={words.create} onClick={() => show([...projectIds].sort((a, b) => recent(b).localeCompare(recent(a))))}>
        <Plus />
        {words.createShort}
      </Button>
      {open && (
        <Suspense fallback={null}>
          <CreateReview provider={provider === "GitHub" ? "GitHub" : "GitLab"} projectIds={open} close={() => show(undefined)} />
        </Suspense>
      )}
    </>
  );
}
