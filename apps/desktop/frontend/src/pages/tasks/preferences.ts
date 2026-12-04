import {
  useSettingsStore,
  type AppSettings,
} from "../../entities/settings/model/settings-store";

export function getReviewPreferences() {
  return useSettingsStore.getState().settings.hostedReview;
}
export function useReviewPreferences() {
  return useSettingsStore((s) => s.settings.hostedReview);
}
export function saveReviewPreferences(
  patch: Partial<AppSettings["hostedReview"]>,
) {
  return useSettingsStore
    .getState()
    .updateSettings({ hostedReview: { ...getReviewPreferences(), ...patch } });
}
