import { useEffect, useRef, useState } from "react";
import { msg } from "../../shared/i18n/use-translate";
import { fileName } from "./file-types";
import { OpenDefaultAppButton } from "./OpenDefaultAppButton";

const sharedVolume = { volume: 1, muted: false };
const playbackPositions = new Map<string, { currentTime: number; playbackRate: number }>();

export function MediaViewer({
  src,
  mimeType,
  filePath,
  workspaceId,
  canOpenExternal = true,
}: {
  src: string;
  mimeType: string;
  filePath: string;
  workspaceId: string;
  canOpenExternal?: boolean;
}) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [failed, setFailed] = useState(false);
  const label = fileName(filePath);
  const cacheKey = `${workspaceId}::${filePath}`;

  useEffect(() => {
    setFailed(false);
    const el = mediaRef.current;
    if (!el) return;
    const state = { ...sharedVolume };
    el.volume = state.volume;
    el.muted = state.muted;
    const onVolumeChange = () => {
      state.volume = el.volume;
      state.muted = el.muted;
      Object.assign(sharedVolume, state);
    };
    const onLoadedMetadata = () => {
      const saved = playbackPositions.get(cacheKey);
      if (saved) {
        el.playbackRate = saved.playbackRate;
        if (Number.isFinite(el.duration)) {
          el.currentTime = Math.min(saved.currentTime, el.duration);
        }
      }
    };
    el.addEventListener("volumechange", onVolumeChange);
    el.addEventListener("loadedmetadata", onLoadedMetadata, { once: true });
    el.src = src;
    return () => {
      el.removeEventListener("volumechange", onVolumeChange);
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      if (el.volume !== state.volume || el.muted !== state.muted) onVolumeChange();
      if (!Number.isNaN(el.duration)) {
        playbackPositions.delete(cacheKey);
        playbackPositions.set(cacheKey, {
          currentTime: el.ended ? 0 : el.currentTime,
          playbackRate: el.playbackRate,
        });
        if (playbackPositions.size > 128) playbackPositions.delete(playbackPositions.keys().next().value!);
      }
      el.pause();
      el.removeAttribute("src");
      el.load();
    };
  }, [src, cacheKey]);

  const commonProps = {
    ref: (el: HTMLMediaElement | null) => {
      mediaRef.current = el;
    },
    src,
    controls: true,
    preload: "metadata" as const,
    "aria-label": label,
    onError: () => setFailed(true),
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background" data-media-viewer>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        {failed ? (
          <p className="text-sm text-muted-foreground" role="alert">
            {msg("Unable to play this media file. The file may be unavailable or use an unsupported codec.")}
          </p>
        ) : mimeType.startsWith("audio/") ? (
          <audio {...commonProps} className="w-full max-w-lg" />
        ) : (
          <video {...commonProps} className="max-h-full max-w-full" />
        )}
      </div>
      {canOpenExternal && (
        <div className="flex items-center justify-end border-t border-border px-3 py-2">
          <OpenDefaultAppButton workspaceId={workspaceId} path={filePath} />
        </div>
      )}
    </div>
  );
}
