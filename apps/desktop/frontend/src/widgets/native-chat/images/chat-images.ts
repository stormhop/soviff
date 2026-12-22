import { isAbsoluteFilePath, isWindowsAbsolute } from "../../../shared/lib/local-path";
import { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remarkMath from "remark-math";
import { providerMarkdown } from "../transcript/lib/provider-markdown";
import { chatMarkdown, prepareChatMarkdown } from "../transcript/lib/chat-markdown";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import type { Attachment, Item, MessagePayload } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { fileName } from "../../editor/file-types";

export type ChatImage = {
  itemId: string;
  index: number;
  name: string;
  alt?: string;
  src?: string;
  path?: string;
  video?: boolean;
};

const videoName = /\.(?:mp4|m4v|mov|webm)$/i;
const mediaMarkup = /!\[|\.(?:mp4|m4v|mov|webm)/i;

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(chatMarkdown).use(remarkRehype);

export function markdownImage(itemId: string, index: number, url: string, alt?: string): ChatImage | undefined {
  const localFile = isWindowsAbsolute(url) || /^file:\/\/\//i.test(url);
  if (!url || url.startsWith("#") || (!localFile && !defaultUrlTransform(url))) return;
  const remote = /^https?:\/\//i.test(url);
  if (!remote && !localFile && (/^[a-z][\w+.-]*:/i.test(url) || url.startsWith("//"))) return;
  let name = fileName(url.split(/[?#]/)[0]);
  try { name = decodeURIComponent(name); } catch {}
  return {
    itemId, index, name: name || alt || msg("Image attachment"), alt,
    ...(remote ? { src: url } : { path: url }),
    ...(videoName.test(name) && { video: true }),
  };
}

export function videoLink(itemId: string, index: number, href: string): ChatImage | undefined {
  const media = markdownImage(itemId, index, href);
  return media?.video && media.path ? media : undefined;
}

export function attachmentImage(itemId: string, index: number, file: Attachment): ChatImage | undefined {
  const name = file.label || (file.path && fileName(file.path)) || msg("Image attachment");
  if (file.kind === "image" && file.content) {
    return { itemId, index, name, src: `data:${file.mimeType || "image/png"};base64,${file.content}` };
  }
  if (file.kind === "file" && /^(?:image|video)\//.test(file.mimeType ?? "") && isAbsoluteFilePath(file.path)) {
    return { itemId, index, name, path: file.path, ...(file.mimeType?.startsWith("video/") && { video: true }) };
  }
}

export function responseImage(itemId: string, index: number, file: Attachment) {
  if (file.kind === "image") return attachmentImage(itemId, -1 - index, file);
}

export function chatImages(items: Item[]) {
  const images: ChatImage[] = [];
  for (const item of items) {
    const payload = item.payload as MessagePayload | undefined;
    if (item.kind === "user_message" || item.kind === "assistant_message") {
      const fromAttachment = item.kind === "assistant_message" ? responseImage : attachmentImage;
      payload?.attachments?.forEach((file, i) => {
        const image = fromAttachment(item.id, i, file);
        if (image) images.push(image);
      });
    }
    if (item.kind !== "assistant_message" || !payload?.text || !mediaMarkup.test(payload.text)) continue;
    const text = prepareChatMarkdown(providerMarkdown(payload.text).text);
    const tree = markdown.runSync(markdown.parse(text), text);
    visit(tree, "element", node => {
      const { href } = node.properties;
      if (node.tagName === "a" && typeof href === "string") {
        const wrapsImage = node.children.length === 1 && node.children[0].type === "element" && node.children[0].tagName === "img";
        const video = wrapsImage ? undefined : videoLink(item.id, node.position?.start.offset ?? 0, href);
        if (video) images.push(video);
        return;
      }
      if (node.tagName !== "img" || typeof node.properties.src !== "string") return;
      const image = markdownImage(item.id, node.position?.start.offset ?? 0, node.properties.src, String(node.properties.alt || ""));
      if (image) images.push(image);
    });
  }
  return images;
}
