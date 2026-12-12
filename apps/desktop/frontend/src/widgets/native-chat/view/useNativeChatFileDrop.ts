import { useEffect, useId, useRef, useState, type DragEvent } from "react";

interface NativeFilesDroppedDetail {
  targetKind?: string;
  targetId?: string;
  files?: string[];
}

export interface UseNativeChatFileDropOptions {
  disabled: boolean;
  onDropFiles: (files: File[]) => void;
  onDropProjectPath: (path: string) => void;
  onDropLocalPaths: (paths: string[]) => void;
}

function hasDroppablePayload(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  const types = Array.from(dataTransfer.types || []);
  return types.includes("application/x-soviff-path") || types.includes("Files");
}

function setCopyDropEffect(dataTransfer: DataTransfer, allow: boolean) {
  if (!allow) {
    dataTransfer.dropEffect = "none";
    return;
  }
  const allowed = dataTransfer.effectAllowed;
  if (
    allowed === "all" ||
    allowed === "copy" ||
    allowed === "copyLink" ||
    allowed === "copyMove" ||
    allowed === "uninitialized"
  ) {
    dataTransfer.dropEffect = "copy";
  }
}

export function useNativeChatFileDrop(options: UseNativeChatFileDropOptions) {
  const { disabled } = options;
  const dropTargetId = useId();
  const dropTargetRef = useRef<HTMLDivElement>(null);
  const [htmlDragActive, setHtmlDragActive] = useState(false);
  const [nativeDragActive, setNativeDragActive] = useState(false);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  useEffect(() => {
    if (disabled) {
      setHtmlDragActive(false);
      setNativeDragActive(false);
    }
  }, [disabled]);

  useEffect(() => {
    const element = dropTargetRef.current;
    if (!element || disabled) {
      setNativeDragActive(false);
      return;
    }
    const sync = () => {
      setNativeDragActive(element.classList.contains("file-drop-target-active"));
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(element, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
      setNativeDragActive(false);
    };
  }, [disabled]);

  useEffect(() => {
    if (disabled) return;
    const onNativeDrop = (event: Event) => {
      const detail = (event as CustomEvent<NativeFilesDroppedDetail>).detail;
      if (!detail || detail.targetId !== dropTargetId || !detail.files?.length) {
        return;
      }
      setNativeDragActive(false);
      setHtmlDragActive(false);
      callbacksRef.current.onDropLocalPaths(detail.files);
    };
    window.addEventListener("soviff:files-dropped", onNativeDrop);
    return () => {
      window.removeEventListener("soviff:files-dropped", onNativeDrop);
    };
  }, [disabled, dropTargetId]);

  useEffect(() => {
    if (!htmlDragActive) return;
    const clear = () => setHtmlDragActive(false);
    document.addEventListener("drop", clear, true);
    document.addEventListener("dragend", clear, true);
    return () => {
      document.removeEventListener("drop", clear, true);
      document.removeEventListener("dragend", clear, true);
    };
  }, [htmlDragActive]);

  const onDragEnterCapture = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDroppablePayload(event.dataTransfer)) return;
    event.preventDefault();
    if (disabled) {
      setCopyDropEffect(event.dataTransfer, false);
      return;
    }
    setCopyDropEffect(event.dataTransfer, true);
    setHtmlDragActive(true);
  };

  const onDragOverCapture = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDroppablePayload(event.dataTransfer)) return;
    event.preventDefault();
    if (disabled) {
      setCopyDropEffect(event.dataTransfer, false);
      setHtmlDragActive(false);
      return;
    }
    setCopyDropEffect(event.dataTransfer, true);
    setHtmlDragActive(true);
  };

  const onDragLeaveCapture = (event: DragEvent<HTMLDivElement>) => {
    const container = dropTargetRef.current;
    if (
      container &&
      event.relatedTarget instanceof Node &&
      container.contains(event.relatedTarget)
    ) {
      return;
    }
    setHtmlDragActive(false);
  };

  const onDropCapture = (event: DragEvent<HTMLDivElement>) => {
    setHtmlDragActive(false);
    setNativeDragActive(false);
    const projectPath = event.dataTransfer.getData("application/x-soviff-path");
    const files = Array.from(event.dataTransfer.files || []);
    if (!projectPath && files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    if (projectPath) {
      callbacksRef.current.onDropProjectPath(projectPath);
    } else {
      callbacksRef.current.onDropFiles(files);
    }
  };

  return {
    dropTargetRef,
    dragActive: !disabled && (htmlDragActive || nativeDragActive),
    dropTargetProps: {
      "data-file-drop-target": disabled ? undefined : "chat",
      "data-file-drop-id": disabled ? undefined : dropTargetId,
      onDragEnterCapture,
      onDragOverCapture,
      onDragLeaveCapture,
      onDropCapture,
    },
  };
}
