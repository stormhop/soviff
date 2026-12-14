import type { Attachment } from "./types";
import { msg } from "../../../shared/i18n/use-translate";

export type DraftAttachment = Attachment & { draftKey?: string; unavailable?: boolean };

let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("soviff-chat-drafts", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("attachments");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    database.catch(() => { database = undefined; });
  }
  return database;
}

async function updateAttachments(update: (store: IDBObjectStore) => void) {
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("attachments", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    update(tx.objectStore("attachments"));
  });
}

export async function storeDraftAttachment(item: Attachment): Promise<DraftAttachment> {
  const content = item.content;
  if (!content || (item.kind !== "image" && content.length < 32768)) return item;
  const draftKey = crypto.randomUUID();
  try {
    await updateAttachments((store) => store.add(content, draftKey));
  } catch {
    throw new Error(msg("Could not save this attachment. Check available storage and try again."));
  }
  return { ...item, draftKey };
}

export function needsDraftContent(item: DraftAttachment) {
  return !!item.draftKey && item.content === undefined && !item.unavailable;
}

export async function restoreDraftAttachment(item: DraftAttachment): Promise<DraftAttachment> {
  if (!item.draftKey || !needsDraftContent(item)) return item;
  const key = item.draftKey;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("attachments").objectStore("attachments").get(key);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (typeof request.result !== "string") reject(new Error("Missing draft attachment"));
      else resolve({ ...item, content: request.result });
    };
  });
}

export function compactAttachment(item: DraftAttachment) {
  return item.draftKey ? { ...item, content: undefined, unavailable: undefined } : item;
}

export function sendableAttachment({ draftKey, unavailable, ...attachment }: DraftAttachment): Attachment {
  return attachment;
}

export async function removeUnusedAttachments(previous: DraftAttachment[] = [], next: DraftAttachment[] = []) {
  const kept = new Set(next.map((item) => item.draftKey));
  const removed = previous.flatMap(({ draftKey }) => draftKey && !kept.has(draftKey) ? [draftKey] : []);
  if (removed.length) await updateAttachments((store) => removed.forEach((key) => store.delete(key)));
}
