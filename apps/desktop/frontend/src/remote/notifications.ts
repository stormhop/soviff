import { deadline } from "/secure.js";
import { useEffect, useState } from "react";
import { post, read } from "./model";

const storage = "soviff.notifications";
type Choice = "on" | "off" | "";
export type NotificationState =
  | "unsupported"
  | "blocked"
  | "new"
  | "on"
  | "off";
export type NotificationResult = "on" | "unreachable" | "blocked" | "failed";

const supported = () =>
  document.documentElement.hasAttribute("data-app") &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

function choice(): Choice {
  try {
    return (localStorage.getItem(storage) as Choice) || "";
  } catch {
    return "";
  }
}

function choose(value: Choice) {
  try {
    localStorage.setItem(storage, value);
  } catch {}
  window.dispatchEvent(new Event("soviff-notifications"));
}

function current(): NotificationState {
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const saved = choice();
  if (saved === "on" && Notification.permission !== "granted") return "new";
  return saved || "new";
}

export function useNotifications() {
  const [state, setState] = useState(current);
  useEffect(() => {
    const update = () => setState(current());
    window.addEventListener("soviff-notifications", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("soviff-notifications", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return state;
}

export function encodeKey(value: ArrayBuffer | null) {
  return btoa(String.fromCharCode(...new Uint8Array(value ?? [])))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function register(confirm: boolean) {
  const info = await read<{ key: string; endpoint: string }>(
    "push",
    {},
    deadline(12000),
  );
  const { pushManager } = await navigator.serviceWorker.ready;
  let subscription = await pushManager.getSubscription();
  if (
    subscription &&
    encodeKey(subscription.options.applicationServerKey) !== info.key
  ) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: info.key,
  });
  if (!confirm && subscription.endpoint === info.endpoint) return true;
  const { sent } = await post<{ sent: boolean }>("push", {
    endpoint: subscription.endpoint,
    client: encodeKey(subscription.getKey("p256dh")),
    auth: encodeKey(subscription.getKey("auth")),
    confirm,
  });
  return sent;
}

export async function enableNotifications(): Promise<NotificationResult> {
  if ((await Notification.requestPermission()) !== "granted") {
    choose(choice());
    return "blocked";
  }
  try {
    const sent = await register(true);
    choose("on");
    return sent ? "on" : "unreachable";
  } catch {
    return "failed";
  }
}

export async function disableNotifications() {
  await post("push", { endpoint: "" });
  choose("off");
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
}

export const postponeNotifications = () => choose("off");

export async function syncNotifications() {
  if (current() === "on") await register(false);
}
