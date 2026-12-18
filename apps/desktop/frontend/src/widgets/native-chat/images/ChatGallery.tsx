import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { TranscriptThread } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { ChatLink } from "../transcript/ChatLink";
import { chatImages, markdownImage, type ChatImage } from "./chat-images";
import { ChatImageViewer, useChatImage } from "./ChatImageViewer";

const Gallery = createContext<{ thread: TranscriptThread | null; open: (image: ChatImage) => void } | null>(null);
export const ImageLink = createContext<{ href: string; file: boolean } | null>(null);

export function ChatGallery({ thread, children }: { thread: TranscriptThread | null; children: ReactNode }) {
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
    {gallery && <ChatImageViewer {...gallery} thread={thread} onClose={() => setGallery(undefined)} />}
  </Gallery.Provider>;
}

export function MarkdownImage({ itemId, src, alt, index }: { itemId: string; src: string; alt?: string; index: number }) {
  const link = useContext(ImageLink);
  const gallery = useContext(Gallery);
  const image = markdownImage(itemId, index, src, alt);
  if (!image) return alt || null;
  if (gallery) return <ChatThumbnail image={image} />;
  return <ChatLink href={link?.href || src} file={link?.file ?? !!image.path}>
    <img loading="lazy" src={src} alt={alt || image.name} className="max-h-85 max-w-full object-contain" />
  </ChatLink>;
}

export function ChatThumbnail({ image, attachment }: { image: ChatImage; attachment?: boolean }) {
  const gallery = useContext(Gallery);
  const link = useContext(ImageLink);
  const { src, loading } = useChatImage(image, gallery?.thread);
  const [failed, setFailed] = useState<string>();
  const label = msg("Open image {{name}}", { name: image.name });
  const preview = () => gallery?.open(image);
  const className = "inline-flex max-w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-md border border-border align-middle focus-visible:ring-2 focus-visible:ring-ring " +
    (attachment ? "size-16" : "");
  const content = src && failed !== src ? (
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
