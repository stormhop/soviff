import { msg } from "../../shared/i18n/use-translate";
import { isAbsoluteFilePath } from "../../shared/lib/local-path";
import { useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { api } from "../../shared/api/client";
import { monaco } from "./monaco";
import { modelPool } from "./models";
import {
  bufferKey,
  setDirty,
  setSectionDirty,
  writableTabFile,
} from "./buffers";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { detectMonacoLanguage, setModelFilePath } from "./monaco-syntax";
export type DiskFile = {
  imageType?: string;
  mimeType?: string;
  gitlink?: boolean;
  content: string;
  mtime: string;
  size: number;
  binary: boolean;
  encoding: string;
  eol: string;
  hash?: string;
};
export class FileDocument {
  model: monaco.editor.ITextModel;
  disk?: DiskFile;
  external?: DiskFile;
  error = "";
  missing = false;
  loading = true;
  revision = 0;
  listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.revision;
  dirty = false;
  private savedVersion = 0;
  private reading = 0;
  private refreshing?: { ticket: number; promise: Promise<void> };
  private writing?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private applying = false;
  private key: string;
  constructor(
    readonly workspaceId: string,
    readonly path: string,
  ) {
    this.key = bufferKey(workspaceId, path);
    this.model = monaco.editor.createModel(
      "",
      detectMonacoLanguage(path, monaco.languages.getLanguages()),
      monaco.Uri.from({ scheme: "file", path: "/" + workspaceId + "/" + path }),
    );
    setModelFilePath(this.model, path);
    this.model.onDidChangeContent(() => {
      if (this.applying) return;
      this.dirty = this.model.getAlternativeVersionId() !== this.savedVersion;
      this.changed();
      this.schedule();
    });
  }
  changed() {
    setDirty(this.key, this.dirty);
    this.revision++;
    this.listeners.forEach((fn) => fn());
  }
  schedule() {
    clearTimeout(this.timer);
    const settings = useSettingsStore.getState().settings;
    if (settings.editorAutoSave && this.dirty && !this.external && !this.missing)
      this.timer = setTimeout(
        () => {
          if (!this.missing && !this.external) void this.save();
        },
        Math.max(100, settings.editorAutoSaveDelayMs || 1000),
      );
  }
  async refresh() {
    if (this.refreshing?.ticket === this.reading) return this.refreshing.promise;
    const ticket = ++this.reading;
    const pending: { promise?: Promise<void> } = {};
    const promise = (async () => {
      try {
        const origin = isAbsoluteFilePath(this.path) && useTabsStore.getState().tabsByWorktree[this.workspaceId]?.find(tab => tab.entityId === this.path)?.location?.linkedFile;
        const file = await api<DiskFile | null>(origin ? "fs/read-linked" : "fs/read", {
          ...(origin || {}),
          ...(!origin && !this.external && !this.error && !this.missing ? { expectedMtime: this.disk?.mtime, expectedHash: this.disk?.hash } : {}),
          workspaceId: this.workspaceId,
          path: this.path,
        });
        if (this.disposed || ticket !== this.reading || this.writing) return;
        if (file === null) return;
        const returned = this.missing;
        this.missing = false;
        if (file.mtime === this.disk?.mtime && file.hash === this.disk?.hash && !this.error && !this.external) {
          if (this.loading || returned) {
            this.loading = false;
            this.changed();
            this.schedule();
          }
          return;
        }
        if (this.dirty) {
          this.external = file;
          this.changed();
        } else this.accept(file);
      } catch (e) {
        if (!this.disposed && ticket === this.reading) {
          this.fail(e);
          this.loading = false;
          this.changed();
        }
      } finally {
        if (this.refreshing?.promise === pending.promise) this.refreshing = undefined;
      }
    })();
    pending.promise = promise;
    this.refreshing = { ticket, promise };
    return promise;
  }
  private fail(e: unknown) {
    this.missing = (e as { code?: string }).code === "file_missing";
    this.error = this.missing ? "" : String(e);
    if (this.missing) {
      clearTimeout(this.timer);
      this.external = undefined;
    }
  }
  accept(file: DiskFile) {
    this.applying = true;
    if (!file.binary) this.model.setValue(file.content);
    if (file.size > 5 * 1024 * 1024 || this.model.getLineCount() > 50000)
      monaco.editor.setModelLanguage(this.model, "plaintext");
    else if (!file.binary) this.model.detectIndentation(true, 2);
    this.applying = false;
    this.savedVersion = this.model.getAlternativeVersionId();
    this.dirty = false;
    this.disk = file;
    this.external = undefined;
    this.error = "";
    this.missing = false;
    this.loading = false;
    this.changed();
  }
  seed(file: DiskFile) {
    if (this.disposed || !this.loading || this.disk || this.dirty || file.binary) return;
    this.accept(file);
  }
  keep() {
    if (this.external) {
      this.disk = this.external;
      this.external = undefined;
      this.changed();
      this.schedule();
    }
  }
  async save() {
    if (this.writing) {
      await this.writing;
      if (this.dirty && !this.error && !this.external && !this.missing) await this.save();
      return;
    }
    if (!this.dirty || !this.disk || this.external) return;
    if (
      useSettingsStore.getState().settings.editorFinalNewline &&
      this.model.getLineMaxColumn(this.model.getLineCount()) > 1
    ) {
      const last = this.model.getFullModelRange().getEndPosition();
      this.model.pushEditOperations(
        [],
        [
          {
            range: monaco.Range.fromPositions(last),
            text: this.model.getEOL(),
          },
        ],
        () => null,
      );
    }
    const content = this.model.getValue(),
      version = this.model.getAlternativeVersionId();
    ++this.reading;
    this.error = "";
    this.writing = api<DiskFile>("fs/write", {
      workspaceId: this.workspaceId,
      path: this.path,
      content,
      expectedMtime: this.disk.mtime,
      expectedHash: this.disk.hash,
      ...(this.missing ? { action: "recreate", encoding: this.disk.encoding } : {}),
    })
      .then((file) => {
        this.disk = file;
        this.missing = false;
        this.savedVersion = version;
        this.dirty = this.model.getAlternativeVersionId() !== version;
      })
      .catch((e) => this.fail(e))
      .finally(() => {
        this.writing = undefined;
        this.changed();
      });
    await this.writing;
    if (this.error) await this.refresh();
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.model.dispose();
    this.listeners.clear();
    setDirty(this.key, false);
  }
}
const documents = modelPool((key) => {
  const [ws, path] = JSON.parse(key);
  return new FileDocument(ws, path);
}, 24, doc => 2 * (doc.model.getValueLength() + (doc.disk?.content?.length ?? 0) + (doc.external?.content?.length ?? 0)));
type DocumentLease = ReturnType<typeof documents.acquire> & {
  key: string;
  tab: string;
  writable: boolean;
  section: boolean;
  views: number;
  unsubscribe?: () => void;
};
const leases = new Map<string, DocumentLease>();

function getLease(
  tab: string,
  ws: string,
  path: string,
  writable: boolean,
  section: boolean,
) {
  const key = JSON.stringify([ws, tab, path]);
  const existing = leases.get(key);
  if (existing) return existing;
  const lease: DocumentLease = {
    ...documents.acquire(bufferKey(ws, path)),
    key,
    tab,
    writable,
    section,
    views: 0,
  };
  leases.set(key, lease);
  if (section) {
    setSectionDirty(ws, tab, path, lease.model.dirty);
    lease.unsubscribe = lease.model.subscribe(() => {
      setSectionDirty(ws, tab, path, lease.model.dirty);
      if (!lease.model.dirty && lease.views === 0) releaseLease(lease);
    });
  }
  return lease;
}

function releaseLease(lease: DocumentLease, discard = false) {
  if (leases.get(lease.key) !== lease) return;
  leases.delete(lease.key);
  lease.unsubscribe?.();
  const doc = lease.model;
  if (lease.section)
    setSectionDirty(doc.workspaceId, lease.tab, doc.path, false);
  if (
    discard &&
    lease.writable &&
    doc.dirty &&
    doc.disk &&
    ![...leases.values()].some((other) => other.writable && other.model === doc)
  ) {
    const tabs = useTabsStore.getState().tabsByWorktree[doc.workspaceId] ?? [];
    const remaining = tabs.find((tab) => writableTabFile(tab) === doc.path);
    if (remaining)
      getLease(remaining.id, doc.workspaceId, doc.path, true, false);
    else doc.accept(doc.external ?? doc.disk);
  }
  lease.release();
}

export async function saveWorkspaceDocuments(workspaceIds: ReadonlySet<string>) {
  const pending = new Set([...leases.values()].map((lease) => lease.model));
  for (const doc of pending) {
    if (!workspaceIds.has(doc.workspaceId) || !doc.dirty) continue;
    await doc.save();
    if (doc.dirty) throw new Error(msg("Could not save {{path}}. Open the file and check it.", { path: doc.path }));
  }
}

export function tabDocument(id: string, ws: string, path: string) {
  return tabFileDocument(id, ws, path);
}
export async function prefetchFileDocument(ws: string, path: string, speculative = false) {
  if (isAbsoluteFilePath(path)) return;
  const lease = documents.acquire(bufferKey(ws, path));
  try {
    const doc = lease.model;
    if (!doc.loading || doc.disk || doc.dirty) return;
    if (speculative) {
      const file = await api<DiskFile | null>("fs/read", {workspaceId:ws,path,mode:"prefetch"});
      if (file) doc.seed(file);
    } else await doc.refresh();
  } finally {
    lease.release();
  }
}
export function tabFileDocument(
  id: string,
  ws: string,
  path: string,
  writable = true,
) {
  return getLease(id, ws, path, writable, false).model;
}

export function sectionFileDocument(id: string, ws: string, path: string) {
  const lease = getLease(id, ws, path, true, true);
  lease.views++;
  let released = false;
  return {
    model: lease.model,
    release() {
      if (released) return;
      released = true;
      lease.views--;
      if (!lease.views && !lease.model.dirty) releaseLease(lease);
    },
  };
}
useTabsStore.subscribe((s, prev) => {
  if (s.tabsByWorktree === prev.tabsByWorktree) return;
  for (const lease of leases.values()) {
    const tabs = s.tabsByWorktree[lease.model.workspaceId];
    if (!tabs) continue;
    const tab = tabs.find((item) => item.id === lease.tab);
    if (!tab) releaseLease(lease, true);
    else if (!lease.section && lease.writable && writableTabFile(tab) !== lease.model.path)
      releaseLease(lease);
  }
});

window.addEventListener("workspace-editors-inactive", (event) => {
  const ws = (event as CustomEvent<string>).detail;
  for (const lease of leases.values()) {
    if (lease.model.workspaceId !== ws || lease.model.dirty) continue;
    releaseLease(lease);
  }
});
