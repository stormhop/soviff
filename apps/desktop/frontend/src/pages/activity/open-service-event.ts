import { create } from "zustand";
import { changeActivity, type Activity } from "../../shared/api/activity";

export const useServicePreview = create<{ event?: Activity }>(() => ({}));

export function openServiceEvent(event: Activity) {
  if (!event.service) return;
  if (!event.readAt) void changeActivity("read", [event]);
  useServicePreview.setState({ event });
}

export function closeServiceEvent() {
  useServicePreview.setState({ event: undefined });
}
