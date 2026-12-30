import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { ImageOff, Loader2, Play } from "lucide-react";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { TranscriptThread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { ChatLink } from "../transcript/ChatLink";
import { chatImages, markdownImage, videoLink, type ChatImage } from "./chat-images";
import { ChatImageViewer, useChatImage, type AddNotes } from "./ChatImageViewer";

export const useChatThread = () => useContext(Gallery)?.thread;
const Gallery = createContext<{ thread: TranscriptThread | null; open: (image: ChatImage) => void } | null>(null);
export const ImageLink = createContext<{ href: string; file: boolean } | null>(null);
export const DetachedTranscript = createContext(false);

export function ChatGallery({ thread, onAddNotes, children }: {
  thread: TranscriptThread | null;
  onAddNotes?: AddNotes;
  children: ReactNode;
}) {
  const [gallery, setGallery] = useState<{ images: ChatImage[]; start: number }>();
  const context = useMemo(() => ({
    thread,
    open(image: ChatImage) {
      const state = useThreadsStore.getState();
      const items = state.itemIdsByThread[thread?.id || ""] || [];
      const images = chatImages(items.map(id => state.itemsById[id]).filter(item =>
        item && !item.preview && state.turnsById[item.turnId]?.status !== "reverted",
      ));
      const start = images.findIndex(entry => entry.itemId === image.itemId && entry.index === image.index);
      setGallery(start === -1 ? { images: [image], start: 0 } : { images, start });
    },
  }), [thread]);
  return <Gallery.Provider value={context}>
    {children}
    {gallery && <ChatImageViewer {...gallery} thread={thread} onAddNotes={onAddNotes} onClose={() => setGallery(undefined)} />}
  </Gallery.Provider>;
}

export function MarkdownImage({ itemId, src, alt, index }: { itemId: string; src: string; alt?: string; index: number }) {
  const link = useContext(ImageLink);
  const gallery = useContext(Gallery);
  const detached = useContext(DetachedTranscript);
  const image = markdownImage(itemId, index, src, alt);
  if (!image) return alt || null;
  if (detached) return alt || image.name;
  if (gallery) return <ChatThumbnail image={image} />;
  return <ChatLink href={link?.href || src} file={link?.file ?? !!image.path}>
    <img loading="lazy" src={src} alt={alt || image.name} className="max-h-85 max-w-full object-contain" />
  </ChatLink>;
}

export function VideoLink({ itemId, index, href, children }: { itemId: string; index: number; href: string; children: ReactNode }) {
  const gallery = useContext(Gallery);
  const detached = useContext(DetachedTranscript);
  if (detached) return <span>{children}</span>;
  const video = gallery ? videoLink(itemId, index, href) : undefined;
  const preview = video && {
    label: msg("Open video {{name}}", { name: video.name }),
    text: true,
    open: () => gallery?.open(video),
  };
  return <ChatLink href={href} file itemId={itemId} preview={preview}>{children}</ChatLink>;
}

export function ChatThumbnail({ image, attachment }: { image: ChatImage; attachment?: boolean }) {
  const gallery = useContext(Gallery);
  const link = useContext(ImageLink);
  const { src, loading } = useChatImage(image, gallery?.thread);
  const [failed, setFailed] = useState<string>();
  const label = image.video ? msg("Open video {{name}}", { name: image.name }) : msg("Open image {{name}}", { name: image.name });
  const preview = () => gallery?.open(image);
  const className = "inline-flex max-w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-md border border-border align-middle focus-visible:ring-2 focus-visible:ring-ring " +
    (attachment ? "size-16" : "");
  const content = src && failed !== src && image.video ? (
    <span className={"relative grid place-items-center " + (attachment ? "size-full" : "min-h-16 min-w-28")}>
      <video src={src + "#t=0.1"} muted playsInline preload="metadata" aria-hidden tabIndex={-1} onError={() => setFailed(src)}
        className={"pointer-events-none " + (attachment ? "size-full object-cover" : "max-h-85 max-w-full")} />
      <span className={"absolute grid place-items-center rounded-full bg-scrim/70 text-on-scrim " + (attachment ? "size-7" : "size-10")}>
        <Play className="size-4 fill-current" />
      </span>
    </span>
  ) : src && failed !== src ? (
    <img loading="lazy" src={src} alt={image.alt || image.name} onError={() => setFailed(src)}
      className={attachment ? "size-full object-cover" : "max-h-85 max-w-full object-contain"} />
  ) : (
    <span className="flex items-center gap-2 p-2 text-xs text-muted-foreground">
      {loading ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <ImageOff className="size-4 shrink-0" />}
      {!attachment && <span className="truncate">{image.alt || image.name}</span>}
    </span>
  );
  if (!attachment && !image.src?.startsWith("data:")) return <ChatLink href={link?.href || image.path || image.src!} file={link?.file ?? !!image.path} preview={{ label, className, open: preview }}>{content}</ChatLink>;
  return <button type="button" className={className} aria-label={label} data-chat-image onClick={preview}>{content}</button>;
}
