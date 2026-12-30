import { lazy, Suspense, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { DetachedTranscript, useChatThread } from "../images/ChatGallery";
import { VisualizationNotice } from "./VisualizationNotice";

const VisualizationFrame = lazy(() => import("./VisualizationFrame"));

export function ChatVisualization({ itemId, path, title }: { itemId: string; path: string; title?: string }) {
  const thread = useChatThread();
  const detached = useContext(DetachedTranscript);
  const label = title || msg("Visualization");
  const request = { workspaceId: thread?.workspaceId, threadId: thread?.id, id: itemId, text: path };
  const available = !detached && !!thread?.id;
  const file = useQuery({
    queryKey: ["chat-visualization", request],
    enabled: available,
    staleTime: 30000,
    retry: false,
    queryFn: ({ signal }) => api<string>("fs/chat-visualization", request, signal),
  });
  if (!available) return <VisualizationNotice text={label} />;
  if (file.data) return (
    <Suspense fallback={<VisualizationNotice text={label} loading />}>
      <VisualizationFrame id={itemId + path} content={file.data} label={label} />
    </Suspense>
  );
  if (file.error) return <VisualizationNotice text={msg("Visualization is unavailable")} />;
  return <VisualizationNotice text={label} loading />;
}
