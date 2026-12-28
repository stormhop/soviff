import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import * as Dialog from "radix-ui/dialog";
import {
  Check, ChevronLeft, ChevronRight, Copy, Download, FileCode2, FileText, Link, Loader2, Maximize, MessageSquarePlus, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg, useTranslate } from "../../../shared/i18n/use-translate";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { ImageViewer, type ImageControls } from "../../editor/ImageViewer";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { fileTarget, openChatFile } from "../transcript/ChatLink";
import { NotesOverlay, NotesPanel } from "./MediaNotes";
import {
  captureFrame, frameKey, markedFile, MAX_NOTE_FRAMES, MAX_NOTE_PIXELS, noteFrames, notesText, sameFrame, type MediaNote,
} from "./notes";
import { VideoPlayer } from "./VideoPlayer";
import type { ChatImage } from "./chat-images";
import type { TranscriptThread } from "../../../entities/session/model/types";

export function useChatImage(image: ChatImage, thread?: TranscriptThread | null) {
  const request = { workspaceId: thread?.workspaceId, threadId: thread?.id, id: image.itemId, text: image.path };
  const query = useQuery({
    queryKey: ["chat-image", request],
    enabled: Boolean(image.path && request.threadId && !image.video),
    staleTime: 30000,
    gcTime: 5000,
    retry: false,
    queryFn: async ({ signal }) => {
      const file = await api<{ mimeType: string; content: string }>("fs/chat-image", request, signal);
      return `data:${file.mimeType};base64,${file.content}`;
    },
  });
  const video = image.video && image.path && thread?.id
    ? "/api/fs/chat-video?" + new URLSearchParams({ workspaceId: thread.workspaceId || "", threadId: thread.id, id: image.itemId, text: image.path })
    : undefined;
  return { src: image.src || video || query.data, loading: query.isLoading };
}

const errorMessage = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

async function readableImage(source: HTMLImageElement) {
  if (!/^https?:/i.test(source.src)) return source;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = source.src;
  await image.decode();
  return image;
}

async function imagePNG(source: HTMLImageElement) {
  const image = await readableImage(source);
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

async function dataURL(src: string) {
  if (src.startsWith("data:")) return src;
  const response = await fetch(src);
  if (!response.ok) throw new Error(response.statusText);
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function saveMedia(image: ChatImage, src: string, thread?: TranscriptThread | null) {
  const href = image.path ? src : await dataURL(src);
  const result = await api<string>("fs/chat-save", image.path
    ? { name: image.name, workspaceId: thread?.workspaceId, threadId: thread?.id, id: image.itemId, text: image.path }
    : { name: image.name, content: href.slice(href.indexOf(",") + 1) });
  if (result !== "download") return;
  const link = document.createElement("a");
  link.href = href;
  link.download = image.name;
  link.click();
}

export type AddNotes = (files: File[], text: string) => Promise<void>;

function Tool({ label, hint, action, pressed, children }: {
  label: string;
  hint?: string;
  action?: () => void;
  pressed?: boolean;
  children: ReactNode;
}) {
  return <Hint label={hint ?? label}>
    <Button type="button" variant="ghost" size="icon-toolbar" aria-label={label} aria-pressed={pressed} disabled={!action} onClick={action}
      className={pressed ? "bg-accent text-accent-foreground" : undefined}>
      {children}
    </Button>
  </Hint>;
}

function CopyTools({ image, path, url }: { image?: ImageControls["image"]; path?: string; url?: string }) {
  const { msg } = useTranslate();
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
    {image !== undefined && <Tool label={msg("Copy image")} action={image ? () => void copy("image") : undefined}>
      {status === "image" ? <Check /> : <Copy />}
    </Tool>}
    {destination && <Tool label={path ? msg("Copy file path") : msg("Copy URL")} action={() => void copy("link")}>
      {status === "link" ? <Check /> : path ? <FileText /> : <Link />}
    </Tool>}
    {status === "error" && <span role="alert" className="absolute right-0 top-full mt-1 rounded-md bg-popover px-3 py-2 text-xs shadow-floating">{msg("Could not copy to clipboard")}</span>}
  </>;
}

export function ChatImageViewer({ images, start, thread, onAddNotes, onClose }: {
  images: ChatImage[];
  start: number;
  thread?: TranscriptThread | null;
  onAddNotes?: AddNotes;
  onClose: () => void;
}) {
  const { msg } = useTranslate();
  const [index, setIndex] = useState(start);
  const [annotating, setAnnotating] = useState(false);
  const [notes, setNotes] = useState<MediaNote[]>([]);
  const [selected, setSelected] = useState<string>();
  const [time, setTime] = useState(0);
  const [videoReady, setVideoReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const frames = useRef(new Map<string, HTMLCanvasElement>());
  const video = useRef<HTMLVideoElement>(null);
  const trigger = useRef(document.activeElement);
  const image = images[index] ?? images[start];
  const { src, loading } = useChatImage(image, thread);
  const root = thread?.workspacePath || thread?.worktree || thread?.repo || "";
  const path = image.path ? fileTarget(image.path, root).path : undefined;
  const url = image.src?.startsWith("data:") ? undefined : image.src;
  const dialog = useRef<HTMLDivElement>(null);
  const written = notes.filter(note => note.text.trim());
  const adding = written.length > 0 && !!onAddNotes;
  function focusViewer() {
    dialog.current?.querySelector<HTMLElement>("[data-image-viewer]")?.focus({ preventScroll: true });
  }
  useLayoutEffect(focusViewer, [index]);
  function step(next: number) {
    frames.current.clear();
    setSelected(undefined);
    setError("");
    setTime(0);
    setVideoReady(false);
    setAnnotating(false);
    setIndex(next);
  }
  const free = !notes.length && !busy;
  const previous = free && index > 0 ? () => step(index - 1) : undefined;
  const next = free && index + 1 < images.length ? () => step(index + 1) : undefined;

  async function finish(after?: () => Promise<unknown>) {
    if (busy) return;
    if (adding) {
      setBusy(true);
      setError("");
      try {
        const files: File[] = [];
        for (const frame of noteFrames(written)) {
          const canvas = frames.current.get(frameKey(frame.time));
          if (!canvas) throw new Error(msg("The marked image could not be added."));
          files.push(await markedFile(canvas, image.name, frame.notes, frame.time));
        }
        await onAddNotes(files, notesText(image.name, written));
        useWorkspaceStore.getState().setToast(msg("Notes added to your draft"));
      } catch (reason) {
        setBusy(false);
        setError(errorMessage(reason));
        return;
      }
    }
    onClose();
    await after?.().catch(reason => useWorkspaceStore.getState().setToast(errorMessage(reason)));
  }

  async function annotate(element: HTMLImageElement | null) {
    if (annotating) {
      setAnnotating(false);
      return;
    }
    setError("");
    try {
      if (image.video) {
        if (!video.current) return;
        video.current.pause();
        captureFrame(video.current);
      } else {
        if (!element) return;
        if (element.naturalWidth * element.naturalHeight > MAX_NOTE_PIXELS) {
          setError(msg("This image is too large to draw notes on."));
          return;
        }
        if (!frames.current.size) frames.current.set(frameKey(), captureFrame(await readableImage(element)));
      }
      setAnnotating(true);
    } catch {
      setError(msg("Notes can't be drawn on this file."));
    }
  }

  function addNote(mark: Pick<MediaNote, "x" | "y" | "width" | "height">) {
    const kept = notes.filter(note => note.text.trim());
    let at: number | undefined;
    if (image.video) {
      const element = video.current;
      if (!element) return;
      const current = element.currentTime;
      at = kept.find(note => sameFrame(note.time, current))?.time ?? current;
      const key = frameKey(at);
      const used = new Set(kept.map(note => frameKey(note.time)));
      if (!used.has(key)) {
        if (used.size >= MAX_NOTE_FRAMES) {
          setError(msg("Up to {{count}} video frames per message. Close to add these notes first.", { count: MAX_NOTE_FRAMES }));
          return;
        }
        try {
          frames.current.set(key, captureFrame(element));
        } catch {
          setError(msg("Notes can't be drawn on this file."));
          return;
        }
      }
    }
    setError("");
    const id = crypto.randomUUID();
    setNotes([...kept, { ...mark, id, text: "", time: at }]);
    setSelected(id);
  }
  function selectNote(id?: string) {
    setNotes(current => current.filter(note => note.text.trim() || note.id === id));
    setSelected(id);
    const at = notes.find(note => note.id === id)?.time;
    if (at === undefined || !video.current) return;
    video.current.pause();
    if (!sameFrame(video.current.currentTime, at)) video.current.currentTime = at;
  }

  const marked = annotating || notes.length > 0;
  const overlay = marked ? (
    <NotesOverlay notes={notes} time={image.video ? time : undefined} annotating={annotating && !busy} selected={selected}
      onSelect={selectNote} onAdd={addNote} onStart={() => video.current?.pause()} />
  ) : undefined;
  const panel = "flex items-center rounded-lg border border-floating-border bg-popover text-popover-foreground shadow-floating";
  const backdrop = marked ? () => {} : onClose;
  const blocked = notes.length ? msg("Close or discard notes to move between files") : undefined;
  const toolbar = (controls?: ImageControls) => {
    const ready = image.video ? videoReady : !!controls?.image;
    return (
      <div className="flex items-center justify-between gap-2 px-2 max-sm:flex-col"
        onClick={event => { if (event.target === event.currentTarget) backdrop(); }}>
        <span aria-live="polite" className={panel + " min-w-0 max-w-full truncate px-3 py-1.5 text-ui sm:flex-initial"}>
          <span className="truncate">{image.name}</span>
        </span>
        <div className={panel + " relative ml-auto max-w-full shrink-0 flex-wrap justify-center gap-0.5 p-1 max-sm:mx-auto"}>
          {images.length > 1 && <>
            <Tool label={msg("Previous image")} hint={blocked} action={previous}><ChevronLeft /></Tool>
            <span className="px-1 text-xs tabular-nums text-muted-foreground">{index + 1} / {images.length}</span>
            <Tool label={msg("Next image")} hint={blocked} action={next}><ChevronRight /></Tool>
            <span className="mx-1 h-4 w-px bg-border" />
          </>}
          {controls && <>
            <Tool label={msg("Zoom out")} action={controls.zoomOut}><ZoomOut /></Tool>
            <Hint label={msg("Actual size")}>
              <Button type="button" variant="ghost" size="xs" className="w-11 tabular-nums"
                aria-label={msg("Actual size")} disabled={!controls.image || marked} onClick={controls.actualSize}>
                {controls.image ? controls.percent + "%" : "—"}
              </Button>
            </Hint>
            <Tool label={msg("Zoom in")} action={controls.zoomIn}><ZoomIn /></Tool>
            <Tool label={msg("Fit to window")} action={controls.fit}><Maximize /></Tool>
            <span className="mx-1 h-4 w-px bg-border" />
          </>}
          {onAddNotes && <Tool label={msg("Add notes")} pressed={annotating}
            action={ready && !busy ? () => void annotate(controls?.image ?? null) : undefined}><MessageSquarePlus /></Tool>}
          <CopyTools image={controls?.image} path={path} url={url} />
          <Tool label={msg("Download")} action={src ? () => {
            setError("");
            void saveMedia(image, src, thread).catch(() => setError(msg("Could not save the file.")));
          } : undefined}><Download /></Tool>
          {image.path && thread?.workspaceId && (
            <Tool label={adding ? msg("Open in editor and add notes to message") : msg("Open in editor")}
              action={busy ? undefined : () => void finish(() => openChatFile(thread, image.itemId, image.path!))}><FileCode2 /></Tool>
          )}
          <Tool label={adding ? msg("Close and add notes to message") : msg("Close")} action={busy ? undefined : () => void finish()}>
            {busy ? <Loader2 className="animate-spin" /> : <X />}
          </Tool>
        </div>
      </div>
    );
  };

  return <Dialog.Root open onOpenChange={open => { if (!open) void finish(); }}>
    <Dialog.Portal container={document.querySelector(".hk-window")}>
      <Dialog.Overlay className="fixed inset-0 z-[60] bg-scrim/85" />
      <Dialog.Content ref={dialog} data-chat-image-viewer aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          focusViewer();
        }}
        onEscapeKeyDown={event => {
          if (event.target instanceof HTMLTextAreaElement) event.preventDefault();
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
          if (event.target === event.currentTarget) backdrop();
        }}>
        <Dialog.Title className="sr-only">{image.video ? msg("Video preview") : msg("Image preview")}</Dialog.Title>
        {image.video && toolbar()}
        <div className={"flex min-h-0 flex-1 gap-2 max-md:flex-col " + (image.video ? "pt-2" : "")}>
          {!image.video ? (
            <ImageViewer key={index} src={src} filePath={image.name} loading={loading} onBackdropClick={backdrop}
              overlay={overlay} locked={marked} renderToolbar={toolbar} />
          ) : src && (
            <VideoPlayer key={index} src={src} name={image.name} video={video} overlay={overlay}
              onTime={setTime} onReady={setVideoReady} onBackdropClick={backdrop} />
          )}
          {marked && (
            <NotesPanel name={image.name} notes={notes} selected={selected} onSelect={selectNote}
              onChange={(id, text) => setNotes(current => current.map(note => note.id === id ? { ...note, text } : note))}
              onRemove={id => {
                setNotes(current => current.filter(note => note.id !== id));
                if (selected === id) setSelected(undefined);
              }}
              onDiscard={() => {
                setNotes([]);
                setSelected(undefined);
              }} />
          )}
        </div>
        {error && <p role="alert" className={panel + " absolute bottom-16 left-1/2 max-w-[calc(100%-2rem)] -translate-x-1/2 px-3 py-2 text-xs"}>{error}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
