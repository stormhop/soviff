import { preloadable } from "../../shared/lib/preloadable";

export const Editor = preloadable(() => import("../editor/Editor"));
export const FileDiff = preloadable(() => import("../diff/FileDiff"));
export const CombinedDiff = preloadable(() => import("../diff/CombinedDiff"));
