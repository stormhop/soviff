import { useRouterStore } from "../../../shared/router/hash-router";

export function openActivity() {
  const router = useRouterStore.getState();
  if (router.route.screen !== "inbox") router.navigate({ screen: "inbox" });
}

export function toggleActivity() {
  const router = useRouterStore.getState();
  if (router.route.screen !== "inbox") return openActivity();
  if (router.historyIndex > 0) window.history.back();
  else router.navigate({ screen: "workspaces" }, { replace: true });
}
