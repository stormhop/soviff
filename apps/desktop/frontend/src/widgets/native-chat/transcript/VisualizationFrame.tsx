import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { msg } from "../../../shared/i18n/use-translate";
import { visualizationDocument, visualizationMessage, visualizationTheme, watchTheme } from "./lib/visualization-frame";
import { VisualizationNotice } from "./VisualizationNotice";

const heights = new Map<string, number>();

export default function VisualizationFrame({ id, content, label }: { id: string; content: string; label: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const theme = useSyncExternalStore(watchTheme, visualizationTheme);
  const source = useMemo(() => visualizationDocument(content, theme), [content, theme]);
  const [height, setHeight] = useState(() => heights.get(id) ?? 160);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = visualizationMessage(event.data);
      if (!message) return;
      setFailed(message === "failed");
      if (message === "failed") return;
      heights.set(id, message.height);
      setHeight(message.height);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [id]);
  if (failed) return <VisualizationNotice text={msg("Could not load the visualization. Check your internet connection.")} />;
  return (
    <iframe
      ref={frame}
      data-chat-visualization=""
      title={label}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={source}
      className="my-3 block w-full border-0 bg-transparent"
      style={{ height }}
    />
  );
}
