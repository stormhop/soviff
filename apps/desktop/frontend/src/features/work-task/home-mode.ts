import { create } from "zustand";
import { requestFocus } from "../../shared/commands/ui-actions";
import { useRouterStore } from "../../shared/router/hash-router";
import type { Choice } from "./selection";

export type HomeMode = "project" | "task";

type HomeTask = { mode: HomeMode; choices: Choice[]; progress: string };

export const useHomeTask = create<HomeTask>(() => ({ mode: "project", choices: [], progress: "" }));

export const setHomeMode = (mode: HomeMode) => useHomeTask.setState({ mode });
export const setHomeChoices = (choices: Choice[]) => useHomeTask.setState({ choices });
export const resetHomeTask = () => useHomeTask.setState({ mode: "project", choices: [], progress: "" });

export function startHomeTask(choices?: Choice[]) {
  useHomeTask.setState((state) => ({ mode: "task", choices: choices ?? state.choices }));
  const router = useRouterStore.getState();
  if (router.route.screen !== "welcome") router.navigate({ screen: "welcome" });
  requestFocus("composer");
}
