import { lazy, Suspense } from "react";
import { useSpaceDialog } from "./space-dialogs";

const SpaceDialogs = lazy(() => import("./SpaceDialogs").then((m) => ({ default: m.SpaceDialogs })));

export function SpaceDialogHost() {
  const open = useSpaceDialog((s) => !!s.request);
  return open ? <Suspense fallback={null}><SpaceDialogs /></Suspense> : null;
}
