import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Pause, Play, VideoOff, Volume2, VolumeX } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { formatMediaTime } from "./notes";

const speeds = [0.5, 1, 1.5, 2];

export function VideoPlayer({ src, name, video, overlay, onTime, onReady, onBackdropClick }: {
  src: string;
  name: string;
  video: RefObject<HTMLVideoElement | null>;
  overlay?: ReactNode;
  onTime: (time: number) => void;
  onReady: (ready: boolean) => void;
  onBackdropClick?: () => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [url, setUrl] = useState(src);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState({ playing: false, time: 0, duration: 0, muted: false, speed: 1 });

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () => setSpace({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    const element = video.current;
    return () => element?.pause();
  }, [video]);

  function sync() {
    const element = video.current;
    if (!element) return;
    setState({
      playing: !element.paused,
      time: element.currentTime,
      duration: Number.isFinite(element.duration) ? element.duration : 0,
      muted: element.muted,
      speed: element.playbackRate,
    });
    onTime(element.currentTime);
  }
  async function recover() {
    onReady(false);
    if (url !== src || /^https?:/i.test(src)) return setFailed(true);
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error();
      setUrl(URL.createObjectURL(await response.blob()));
    } catch {
      setFailed(true);
    }
  }
  function toggle() {
    const element = video.current;
    if (!element || failed) return;
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  }
  const scale = size && space.width ? Math.min(1, (space.width - 32) / size.width, (space.height - 32) / size.height) : 1;
  const playLabel = state.playing ? msg("Pause") : msg("Play");
  const soundLabel = state.muted ? msg("Unmute") : msg("Mute");
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col outline-none" data-image-viewer tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== " " || event.target !== event.currentTarget) return;
        event.preventDefault();
        toggle();
      }}>
      <div ref={area} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden"
        onClick={event => { if (event.target === event.currentTarget) onBackdropClick?.(); }}>
        {failed ? (
          <div role="alert" className="flex flex-col items-center gap-3 text-sm text-on-scrim">
            <VideoOff className="size-10" />{msg("This video can't be played here.")}
          </div>
        ) : (
          <div className="relative" style={size ? { width: size.width * scale, height: size.height * scale } : { visibility: "hidden" }}>
            <video ref={video} src={url} aria-label={name} preload="auto" playsInline className="block size-full"
              onLoadedMetadata={event => {
                const { videoWidth: width, videoHeight: height } = event.currentTarget;
                if (!width || !height) return setFailed(true);
                setSize({ width, height });
                sync();
              }}
              onLoadedData={() => onReady(true)}
              onTimeUpdate={sync} onSeeked={sync} onPlay={sync} onPause={sync} onVolumeChange={sync} onRateChange={sync} onDurationChange={sync}
              onError={() => void recover()}
              onClick={toggle} />
            {overlay}
          </div>
        )}
      </div>
      {!failed && (
        <div role="group" aria-label={msg("Video controls")}
          className="mx-auto flex w-full max-w-2xl items-center gap-2 rounded-lg border border-floating-border bg-popover px-2 py-1 text-popover-foreground shadow-floating">
          <Hint label={playLabel}>
            <Button type="button" variant="ghost" size="icon-toolbar" aria-label={playLabel} onClick={toggle}>{state.playing ? <Pause /> : <Play />}</Button>
          </Hint>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatMediaTime(state.time)} / {formatMediaTime(state.duration)}</span>
          <input type="range" className="min-w-0 flex-1 accent-primary" aria-label={msg("Position")}
            aria-valuetext={msg("{{time}} of {{duration}}", { time: formatMediaTime(state.time), duration: formatMediaTime(state.duration) })}
            min={0} max={state.duration || 0} step={0.05} value={Math.min(state.time, state.duration)} disabled={!state.duration}
            onKeyDown={event => event.stopPropagation()}
            onChange={event => {
              if (video.current) video.current.currentTime = Number(event.target.value);
              setState(current => ({ ...current, time: Number(event.target.value) }));
            }} />
          <Hint label={msg("Playback speed")}>
            <Button type="button" variant="ghost" size="xs" className="w-11 tabular-nums" aria-label={msg("Playback speed") + " " + state.speed + "×"}
              onClick={() => { if (video.current) video.current.playbackRate = speeds[(speeds.indexOf(state.speed) + 1) % speeds.length]; }}>{state.speed}×</Button>
          </Hint>
          <Hint label={soundLabel}>
            <Button type="button" variant="ghost" size="icon-toolbar" aria-label={soundLabel}
              onClick={() => { if (video.current) video.current.muted = !video.current.muted; }}>{state.muted ? <VolumeX /> : <Volume2 />}</Button>
          </Hint>
        </div>
      )}
    </div>
  );
}
