import { create } from "zustand";
import type { Service } from "./connections";

export type SpaceRequest =
  | { kind: "create"; projectIds?: string[] }
  | { kind: "connect" | "token" | "disconnect"; spaceId: string; service: Service }
  | { kind: "move"; projectIds: string[]; spaceId: string };

export const useSpaceDialog = create<{ request?: SpaceRequest }>(() => ({}));
export const openSpaceDialog = (request: SpaceRequest) => useSpaceDialog.setState({ request });
export const closeSpaceDialog = () => useSpaceDialog.setState({ request: undefined });
