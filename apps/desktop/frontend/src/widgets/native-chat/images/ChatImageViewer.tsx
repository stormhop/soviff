import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import * as Dialog from "radix-ui/dialog";
import { Check, ChevronLeft, ChevronRight, Copy, FileText, Link, Maximize, X, ZoomIn, ZoomOut } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { ImageViewer, type ImageControls } from "../../editor/ImageViewer";
import { fileTarget } from "../transcript/ChatLink";
import type { ChatImage } from "./chat-images";
import type { TranscriptThread } from "../../../entities/session/model/types";

export function useChatImage(image: ChatImage, thread?: TranscriptThread | null) {
  const request = { workspaceId: thread?.workspaceId, threadId: thread?.id, id: image.itemId, text: image.path };
  const query = useQuery({
    queryKey: ["chat-image", request],
    enabled: Boolean(image.path && request.workspaceId),
    staleTime: 30000,
    gcTime: 5000,
    retry: false,
    queryFn: async ({ signal }) => {
      const file = await api<{ mimeType: string; content: string }>("fs/chat-image", request, signal);
      return `data:${file.mimeType};base64,${file.content}`;
    },
  });
  return { src: image.src || query.data, loading: query.isLoading };
}

async function imagePNG(source: HTMLImageElement) {
  let image = source;
  if (/^https?:/i.test(source.src)) {
    image = new Image();
    image.crossOrigin = "anonymous";
    image.src = source.src;
    await image.decode();
  }
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(msg("Could not copy to clipboard"));
  context.drawImage(image, 0, 0);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/png");
  });
}

function Tool({ label, action, children }: { label: string; action?: () => void; children: ReactNode }) {
  return <Hint label={label}>
    <Button type="button" variant="ghost" size="icon-toolbar" aria-label={label} disabled={!action} onClick={action}>
      {children}
    </Button>
  </Hint>;
}

function CopyTools({ image, path, url }: { image: ImageControls["image"]; path?: string; url?: string }) {
  const destination = path || url;
  const [status, setStatus] = useState<"image" | "link" | "error">();
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy(kind: "image" | "link") {
    try {
      if (kind === "image" && image) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": imagePNG(image) })]);
      } else if (destination) {
        await copyText(destination);
      }
      setStatus(kind);
    } catch {
      setStatus("error");
    }
  }

  return <>
    <Tool label={msg("Copy image")} action={image ? () => void copy("image") : undefined}>
      {status === "image" ? <Check /> : <Copy />}
    </Tool>
    {destination && <Tool label={path ? msg("Copy file path") : msg("Copy URL")} action={() => void copy("link")}>
      {status === "link" ? <Check /> : path ? <FileText /> : <Link />}
    </Tool>}
    {status === "error" && <span role="alert" className="absolute right-0 top-full mt-1 rounded-md bg-popover px-3 py-2 text-xs shadow-floating">{msg("Could not copy to clipboard")}</span>}
  </>;
}

export function ChatImageViewer({ images, start, thread, onClose }: {
  images: ChatImage[];
  start: number;
  thread?: TranscriptThread | null;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(start);
  const trigger = useRef(document.activeElement);
  const image = images[index] ?? images[start];
  const { src, loading } = useChatImage(image, thread);
  const root = thread?.workspacePath || thread?.worktree || thread?.repo || "";
  const path = image.path ? fileTarget(image.path, root).path : undefined;
  const url = image.src?.startsWith("data:") ? undefined : image.src;
  const dialog = useRef<HTMLDivElement>(null);
  function focusViewer() {
    dialog.current?.querySelector<HTMLElement>("[data-image-viewer]")?.focus({ preventScroll: true });
  }
  useLayoutEffect(focusViewer, [index]);
  const previous = index > 0 ? () => setIndex(index - 1) : undefined;
  const next = index + 1 < images.length ? () => setIndex(index + 1) : undefined;
  const panel = "flex items-center rounded-lg border border-floating-border bg-popover text-popover-foreground shadow-floating";

  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal container={document.querySelector(".hk-window")}>
      <Dialog.Overlay className="fixed inset-0 z-[60] bg-scrim/85" />
      <Dialog.Content ref={dialog} data-chat-image-viewer aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          focusViewer();
        }}
        className="fixed inset-0 z-[61] flex select-none flex-col px-2 pb-2 pt-10 text-on-scrim outline-none [--wails-draggable:no-drag]"
        onCloseAutoFocus={event => {
          if (trigger.current instanceof HTMLElement && trigger.current.isConnected) {
            event.preventDefault();
            trigger.current.focus({ preventScroll: true });
          }
        }}
        onKeyDown={event => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          if (event.key === "ArrowLeft") previous?.();
          else if (event.key === "ArrowRight") next?.();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={event => {
          event.stopPropagation();
          if (event.target === event.currentTarget) onClose();
        }}>
        <Dialog.Title className="sr-only">{msg("Image preview")}</Dialog.Title>
        <ImageViewer key={index} src={src} filePath={image.name} loading={loading} onBackdropClick={onClose}
          renderToolbar={controls => (
            <div className="flex items-center justify-between gap-2 px-2 max-sm:flex-col"
              onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
              <span aria-live="polite" className={panel + " min-w-0 max-w-full truncate px-3 py-1.5 text-ui sm:flex-initial"}>
                <span className="truncate">{image.name}</span>
              </span>
              <div className={panel + " relative ml-auto max-w-full shrink-0 flex-wrap justify-center gap-0.5 p-1 max-sm:mx-auto"}>
                {images.length > 1 && <>
                  <Tool label={msg("Previous image")} action={previous}><ChevronLeft /></Tool>
                  <span className="px-1 text-xs tabular-nums text-muted-foreground">{index + 1} / {images.length}</span>
                  <Tool label={msg("Next image")} action={next}><ChevronRight /></Tool>
                  <span className="mx-1 h-4 w-px bg-border" />
                </>}
                <Tool label={msg("Zoom out")} action={controls.zoomOut}><ZoomOut /></Tool>
                <Hint label={msg("Actual size")}>
                  <Button type="button" variant="ghost" size="xs" className="w-11 tabular-nums"
                    aria-label={msg("Actual size")} disabled={!controls.image} onClick={controls.actualSize}>
                    {controls.image ? controls.percent + "%" : "—"}
                  </Button>
                </Hint>
                <Tool label={msg("Zoom in")} action={controls.zoomIn}><ZoomIn /></Tool>
                <Tool label={msg("Fit to window")} action={controls.fit}><Maximize /></Tool>
                <span className="mx-1 h-4 w-px bg-border" />
                <CopyTools image={controls.image} path={path} url={url} />
                <Tool label={msg("Close")} action={onClose}><X /></Tool>
              </div>
            </div>
          )} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
