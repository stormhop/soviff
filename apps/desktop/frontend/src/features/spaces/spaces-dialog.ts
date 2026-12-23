import { create } from "zustand";

export type SpacesDialogRequest = { create?: boolean; projectId?: string };

export const useSpacesDialog = create<{ request?: SpacesDialogRequest }>(() => ({}));
export const openSpacesDialog = (request: SpacesDialogRequest = {}) => useSpacesDialog.setState({ request });
export const closeSpacesDialog = () => useSpacesDialog.setState({ request: undefined });
