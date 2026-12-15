import { useEffect, useRef } from "react";
import { queryClient } from "../../shared/api/query-client";
import { Editor, FileDiff } from "../tab-group/file-views";
import { fileSectionQuery } from "../diff/file-section-query";

export function useFileIntent(ws: string) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, [ws]);
  function prepare(path: string, scope?: string, previousPath?: string) {
    cancel();
    void (scope ? FileDiff : Editor).preload().catch(() => undefined);
    timer.current = setTimeout(() => {
      if (scope) {
        void queryClient.prefetchQuery({ ...fileSectionQuery(ws, scope, path, previousPath), gcTime: 15000 });
      } else {
        void import("../editor/document")
          .then(({ prefetchFileDocument }) => prefetchFileDocument(ws, path, true))
          .catch(() => undefined);
      }
    }, 90);
  }
  return { prepare, cancel };
}
