import { useState } from "react";
import { useTranslate } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Bone } from "../../shared/ui/skeleton";
import "./task-markdown.css";

export function AvatarImage({ src, fallback, initials }: { src?: string; fallback?: string; initials: string }) {
  const [state, setState] = useState<{ source: string; loaded: boolean }>();
  const ready = state?.source === src ? state?.loaded : undefined;
  if (!src || ready === false)
    return fallback && fallback !== src ? <AvatarImage src={fallback} initials={initials} /> : <>{initials}</>;
  return (
    <>
      {!ready && initials}
      <img
        key={src}
        src={src}
        className={ready ? "absolute inset-0" : "absolute inset-0 opacity-0"}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        draggable={false}
        onLoad={() => setState({ source: src, loaded: true })}
        onError={() => setState({ source: src, loaded: false })}
      />
    </>
  );
}

export function TaskImage({ src, alt, width, height, retryable = true }: {
  src?: string; alt: string; width?: number; height?: number; retryable?: boolean;
}) {
  const { msg } = useTranslate();
  const [failed, setFailed] = useState("");
  const [loaded, setLoaded] = useState("");
  const label = alt || msg("Image attachment");
  if (!src || failed === src)
    return (
      <span className="task-image-unavailable" role="group" aria-label={label}>
        <span>{msg("Unable to preview image")}</span>
        {alt && <span className="max-w-80 truncate">{alt}</span>}
        {src && retryable && (
          <Button type="button" size="xs" variant="outline" onClick={() => setFailed("")}>
            {msg("Retry attachment")}
          </Button>
        )}
      </span>
    );
  return (
    <span className="task-image" data-small={!!height && height <= 48 || undefined} data-loading={loaded !== src || undefined}>
      {loaded !== src && (
        <span className="loading-cue absolute inset-0" role="status" aria-label={msg("Loading…")}>
          <Bone className="size-full rounded-md" />
        </span>
      )}
      <img
        key={src}
        src={src}
        alt={label}
        width={width && width > 0 && width <= 8192 ? width : undefined}
        height={height && height > 0 && height <= 8192 ? height : undefined}
        tabIndex={0}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(src)}
        onError={() => {
          setLoaded("");
          setFailed(src);
        }}
      />
    </span>
  );
}
