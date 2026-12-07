import { lazy, Suspense } from "react";
import { msg } from "../../shared/i18n/use-translate";
import type { DiskFile } from "../editor/document";
import { isPdfMime, isSvgExt, fileExtension, mimeTypeForFile, rawFileUrl } from "../editor/file-types";
import { ImageViewer } from "../editor/ImageViewer";

const Pdf = lazy(() => import("../editor/Pdf"));

function DiffMediaPane({
  label,
  file,
  filePath,
  mimeType,
  layout,
  rawSrc,
}: {
  label: string;
  file: DiskFile;
  filePath: string;
  mimeType: string;
  layout: "fill" | "intrinsic";
  rawSrc?: string;
}) {
  const intrinsic = layout === "intrinsic";
  const hasContent = Boolean(file.content || (file.encoding === "raw" && rawSrc));
  const ext = fileExtension(filePath);

  if (!hasContent) {
    return (
      <div className={"flex min-h-0 flex-col overflow-hidden rounded-md bg-muted/10 " + (intrinsic ? "h-auto" : "h-full")}>
        <div className="px-3 py-2 text-xs font-medium text-muted-foreground">{label}</div>
        <div
          className={
            "flex items-center justify-center bg-muted/20 p-6 text-sm text-muted-foreground " +
            (intrinsic ? "min-h-32" : "flex-1")
          }
        >
          {msg("No preview")}
        </div>
      </div>
    );
  }

  return (
    <div className={"flex min-h-0 flex-col overflow-hidden rounded-md bg-muted/10 " + (intrinsic ? "h-auto" : "h-full")}>
      <div className="px-3 py-2 text-xs font-medium text-muted-foreground">{label}</div>
      <div className={"min-h-0 " + (intrinsic ? "flex-none" : "flex flex-1 flex-col")}>
        {isPdfMime(mimeType) ? (
          <Suspense fallback={<div aria-label={msg("PDF")} aria-busy="true" className="p-6" />}>
            <div className={intrinsic ? "h-[480px] flex flex-col" : "flex h-full min-h-0 flex-1 flex-col"}>
              <Pdf
                src={file.encoding === "raw" ? rawSrc : undefined}
                data={file.encoding === "raw" ? undefined : file.content}
                binary={file.binary}
                filePath={filePath}
              />
            </div>
          </Suspense>
        ) : (
          <ImageViewer
            src={file.encoding === "raw" ? rawSrc : undefined}
            svgSource={isSvgExt(ext) && !file.binary ? file.content : undefined}
            base64={file.encoding === "raw" || (isSvgExt(ext) && !file.binary) ? undefined : file.content}
            mimeType={mimeType || "image/png"}
            byteSize={file.size}
            filePath={filePath}
            layout={layout}
          />
        )}
      </div>
    </div>
  );
}

export function ImageDiffViewer({
  original,
  modified,
  filePath,
  workspaceId,
  sideBySide,
  layout = "fill",
}: {
  original: DiskFile;
  modified: DiskFile;
  filePath: string;
  workspaceId: string;
  sideBySide: boolean;
  layout?: "fill" | "intrinsic";
}) {
  const mime = mimeTypeForFile(
    filePath,
    modified.mimeType || modified.imageType || original.mimeType || original.imageType,
  );
  const intrinsic = layout === "intrinsic";
  const modifiedRawSrc =
    modified.encoding === "raw" ? rawFileUrl(workspaceId, filePath, modified.mtime) : undefined;
  const gridTemplateRows =
    !sideBySide && !intrinsic
      ? `${original.content ? "minmax(32rem, 1fr)" : "auto"} ${modified.content || modifiedRawSrc ? "minmax(32rem, 1fr)" : "auto"}`
      : undefined;

  return (
    <div
      className={
        "grid min-h-0 flex-1 gap-3 p-3 " +
        (intrinsic ? "h-auto " : "h-full ") +
        (sideBySide ? "grid-cols-2" : "grid-cols-1") +
        (!sideBySide && !intrinsic ? " overflow-y-auto" : "")
      }
      style={gridTemplateRows ? { gridTemplateRows } : undefined}
      data-image-diff-viewer
    >
      <DiffMediaPane
        label={msg("Original")}
        file={original}
        filePath={filePath}
        mimeType={mime}
        layout={layout}
      />
      <DiffMediaPane
        label={msg("Modified")}
        file={modified}
        filePath={filePath}
        mimeType={mime}
        layout={layout}
        rawSrc={modifiedRawSrc}
      />
    </div>
  );
}
