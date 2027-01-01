const version = "__VERSION__";
const files = __FILES__;
const cacheName = "soviff-" + version;

addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(files.map((url) => new Request(url, { cache: "reload" }))),
      )
      .then(() => skipWaiting()),
  );
});

addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith("soviff-") && name !== cacheName)
            .map((name) => caches.delete(name)),
        ),
      ),
  );
});

const ru = (self.navigator.language || "").startsWith("ru");
const alerts = {
  approval: ru
    ? ["Агент ждёт разрешения", "Откройте чат, чтобы ответить."]
    : ["Agent needs permission", "Open the chat to answer."],
  question: ru
    ? ["Агент задал вопрос", "Откройте чат, чтобы посмотреть."]
    : ["Agent asked a question", "Open the chat to see it."],
  completed: ru
    ? ["Агент закончил", "Откройте чат, чтобы посмотреть результат."]
    : ["Agent finished", "Open the chat to see the result."],
  failed: ru
    ? ["Агент остановился с ошибкой", "Откройте чат, чтобы посмотреть."]
    : ["Agent stopped with an error", "Open the chat to see it."],
  ready: ru
    ? ["Уведомления включены", "Soviff сообщит, когда понадобитесь агенту."]
    : ["Notifications are on", "Soviff will tell you when an agent needs you."],
};

addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {}
  const [title, body] = alerts[message.kind] || [
    "Soviff",
    ru ? "Есть новости от агента." : "There is news from an agent.",
  ];
  event.waitUntil(
    registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      tag: message.thread || "soviff",
      renotify: true,
      data: { chat: message.thread || "" },
    }),
  );
});

addEventListener("notificationclick", (event) => {
  event.notification.close();
  const chat = event.notification.data?.chat || "";
  event.waitUntil(
    clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        if (!windows.length)
          return clients.openWindow(
            chat ? "/?chat=" + encodeURIComponent(chat) : "/",
          );
        windows[0].postMessage({ chat });
        return windows[0].focus();
      }),
  );
});

addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== location.origin ||
    !files.includes(url.pathname)
  )
    return;
  event.respondWith(
    caches
      .open(cacheName)
      .then((cache) => cache.match(url.pathname))
      .then((cached) => cached || fetch(event.request)),
  );
});
