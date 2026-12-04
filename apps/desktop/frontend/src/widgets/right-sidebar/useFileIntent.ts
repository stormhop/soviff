import { useEffect, useRef } from "react";
import { queryClient } from "../../shared/api/query-client";
import { fileSectionQuery } from "../diff/file-section-query";

export function useFileIntent(ws: string) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, [ws]);
  function prepare(path: string, scope?: string, previousPath?: string) {
    cancel();
    timer.current = setTimeout(() => {
      if (scope) {
        void import("../diff/FileDiff").catch(() => undefined);
        void queryClient.prefetchQuery({ ...fileSectionQuery(ws, scope, path, previousPath), gcTime: 15000 });
      } else {
        void import("../editor/Editor").catch(() => undefined);
        void import("../editor/document")
          .then(({ prefetchFileDocument }) => prefetchFileDocument(ws, path, true))
          .catch(() => undefined);
      }
    }, 90);
  }
  return { prepare, cancel };
}
