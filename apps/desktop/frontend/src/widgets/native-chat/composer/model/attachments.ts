import type { Attachment } from "../../../../entities/session/model/types";
import { api } from "../../../../shared/api/client";
import { msg } from "../../../../shared/i18n/use-translate";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const INLINE_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export function isStoredFileAttachment(attachment: { kind: string; path?: string }) {
  return (
    (attachment.kind === "file" || attachment.kind === "folder") &&
    Boolean(attachment.path?.startsWith("/"))
  );
}

async function smallTextContent(file: File): Promise<string | null> {
  if (file.size > 64000) return null;
  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    return content.includes("\0") ? null : content;
  } catch {
    return null;
  }
}

async function uploadChatAttachment(file: File): Promise<Attachment> {
  const query = new URLSearchParams({
    name: file.name || "attachment",
    type: file.type,
  });
  const response = await fetch(`/api/chat/attachment?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || msg("Could not attach {{v0}}", { v0: file.name }));
  }
  return data as Attachment;
}

function readImageAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_IMAGE_BYTES) {
      reject(new Error(msg("Image exceeds the 5 MB limit")));
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        kind: "image",
        label: file.name,
        mimeType: file.type,
        content: String(reader.result).split(",")[1],
      });
    reader.onerror = () => reject(new Error(msg("Could not read the image")));
    reader.readAsDataURL(file);
  });
}

export async function attachLocalFile(
  file: File,
  options: {
    inlineImages: boolean;
    onAttach: (attachment: Attachment) => void;
    onError: (message: string) => void;
  },
) {
  const { inlineImages, onAttach, onError } = options;
  if (
    INLINE_IMAGE_TYPES.has(file.type) &&
    file.size <= MAX_IMAGE_BYTES &&
    inlineImages
  ) {
    try {
      onAttach(await readImageAttachment(file));
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
    return;
  }
  const content = file.type.startsWith("image/") ? null : await smallTextContent(file);
  if (content !== null) {
    onAttach({ kind: "file", label: file.name, path: file.name, content });
    return;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    onError(msg("Attachments must fit within 50 MB"));
    return;
  }
  try {
    onAttach(await uploadChatAttachment(file));
  } catch (error) {
    onError(error instanceof Error ? error.message : String(error));
  }
}

export async function attachLocalPath(
  path: string,
  options: {
    inlineImages: boolean;
    onAttach: (attachment: Attachment) => void;
    onError: (message: string) => void;
  },
) {
  try {
    const file = await api<Attachment>("chat/attachment/path", {
      path,
      inlineImages: options.inlineImages,
    });
    options.onAttach(file);
  } catch (error) {
    options.onError(error instanceof Error ? error.message : String(error));
  }
}

export async function attachProjectPath(
  path: string,
  options: {
    repo: string;
    workspaceId?: string;
    mentionPrompt?: string;
    onAttach: (attachment: Attachment, mentionPrompt?: string) => void;
    onError: (message: string) => void;
  },
) {
  try {
    const file = await api<Attachment>("project/attachment", {
      repo: options.repo,
      workspaceId: options.workspaceId,
      path,
    });
    options.onAttach(file, options.mentionPrompt);
  } catch (error) {
    options.onError(error instanceof Error ? error.message : String(error));
  }
}
