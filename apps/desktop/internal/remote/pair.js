import {
  setup,
  hello,
  remoteFetch,
  deadline,
  invitationFrom,
  remembered,
  discard,
} from "./secure.js";

let fragment = location.hash.slice(1);
let target = new URLSearchParams(location.search).get("chat") || "";
history.replaceState(null, "", "/");
window.addEventListener("hashchange", () => {
  if (location.hash) location.reload();
});
const ru = navigator.language.startsWith("ru");
const t = (en, localized) => (ru ? localized : en);
document.documentElement.lang = ru ? "ru" : "en";
const find = (selector) => document.querySelector(selector);
const main = find("main");
const code = find("output");
const status = find("main p");
const retry = find("#retry");
const manual = find("#manual");
const input = find("#link");
const submit = find("#connect");
const install = find("#install");
const scanner = find("#scan");
const camera = find("#camera");
const app = document.documentElement.hasAttribute("data-app");
const standalone =
  matchMedia("(display-mode: standalone)").matches ||
  navigator.standalone === true;
const apple =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

manual.querySelector("label").textContent = t(
  "Or paste the pairing link copied from Soviff on your computer.",
  "Или вставьте ссылку для подключения, скопированную в Soviff на компьютере.",
);
submit.textContent = t("Connect", "Подключиться");
scanner.textContent = t("Scan QR code", "Сканировать QR-код");
scanner.hidden = !navigator.mediaDevices?.getUserMedia;
camera.querySelector("p").textContent = t(
  "Point the camera at the QR code in Soviff on your computer.",
  "Наведите камеру на QR-код в Soviff на компьютере.",
);
camera.querySelector("button").textContent = t("Cancel", "Отмена");
find("#continue").textContent = t(
  "Continue in the browser",
  "Продолжить в браузере",
);
for (const text of [
  t("Tap Share in the browser.", "Нажмите «Поделиться» в браузере."),
  t("Choose Add to Home Screen.", "Выберите «На экран „Домой“»."),
  t(
    "Open Soviff from the Home Screen and scan the same QR code again.",
    "Откройте Soviff с экрана «Домой» и снова отсканируйте тот же QR-код.",
  ),
]) {
  const item = document.createElement("li");
  item.textContent = text;
  install.querySelector("ol").append(item);
}

function accept(text) {
  try {
    fragment = invitationFrom(text);
    step = "setup";
    connect();
  } catch {
    fail("invitation");
  }
}
input.oninput = () => {
  submit.disabled = !input.value.trim();
};
submit.onclick = () => {
  const text = input.value.trim();
  input.value = "";
  submit.disabled = true;
  accept(text);
};
scanner.onclick = async () => {
  const controller = new AbortController();
  camera.querySelector("button").onclick = () => controller.abort();
  camera.hidden = false;
  try {
    const { scan } = await import("/scan.js");
    const text = await scan(camera.querySelector("video"), controller.signal);
    camera.hidden = true;
    if (text) accept(text);
  } catch {
    camera.hidden = true;
    status.textContent = t(
      "Camera unavailable. Allow access in the browser settings or paste the link.",
      "Камера недоступна. Разрешите доступ в настройках браузера или вставьте ссылку.",
    );
  }
};
const messages = {
  invitation: t(
    "The QR link is incomplete or belongs to another address. Scan the code in Soviff on your computer.",
    "В ссылке не хватает данных или она от другого адреса. Отсканируйте код в Soviff на компьютере.",
  ),
  missing: t(
    "Disconnected. In Soviff on your computer open Settings → Remote access and scan the QR code.",
    "Нет подключения. Откройте в Soviff на компьютере «Настройки → Удалённый доступ» и отсканируйте QR-код.",
  ),
  rejected: t(
    "This QR code has expired or was already scanned. Generate a new code in Soviff.",
    "Срок действия QR-кода истёк или его уже сканировали. Создайте новый код в Soviff.",
  ),
  ended: t(
    "Pairing was cancelled or timed out. Request a new QR code.",
    "Подключение отменено или истекло время подтверждения. Запросите новый QR-код.",
  ),
  denied: t(
    "Disconnected. Access was revoked or expired. Pair again in Soviff.",
    "Нет подключения. Доступ отозван или истёк. Подключитесь заново в Soviff.",
  ),
  unsupported: t(
    "Update your browser and open the link in Safari or Chrome.",
    "Обновите браузер и откройте ссылку в Safari или Chrome.",
  ),
  version: t(
    "Update Soviff on your computer and reopen this app.",
    "Обновите Soviff на компьютере и откройте приложение заново.",
  ),
  client: t(
    "Paired, but the interface failed to load. Retry without scanning again.",
    "Устройство подключено, но интерфейс не загрузился. Повторите без нового QR-кода.",
  ),
  network: t(
    "Cannot reach your computer. Check that it is awake, online and Soviff is running. Retrying…",
    "Не удаётся связаться с компьютером. Проверьте, что он не спит, в сети и Soviff запущен. Повторяем…",
  ),
  limit: t(
    "Too many attempts. Wait a minute before retrying.",
    "Слишком много попыток. Повторите через минуту.",
  ),
};
retry.textContent = t("Retry", "Повторить");
let step = "setup",
  running = false,
  live = false,
  timer;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function fail(reason) {
  const again = ["network", "client", "limit", "version"].includes(reason);
  if (!again) code.textContent = "";
  status.textContent = messages[reason];
  install.hidden = true;
  retry.hidden = !again;
  manual.hidden = ![
    "missing",
    "invitation",
    "rejected",
    "ended",
    "denied",
  ].includes(reason);
  clearTimeout(timer);
  if (reason === "network") timer = setTimeout(connect, 5000);
}
async function post(path) {
  const response = await remoteFetch("/v1/pair" + path, {
    method: "POST",
    cache: "no-store",
    signal: deadline(14000),
  });
  if (response.status === 429) throw Error("limit");
  if ([401, 403].includes(response.status))
    throw Error(path ? "ended" : "rejected");
  if (!response.ok) throw Error("network");
  return response;
}
async function open(saved) {
  try {
    const { mount } = await import("/reader.js");
    mount(
      (reason) => {
        live = true;
        if (reason === "denied") void discard();
        fail(reason);
      },
      saved,
      target,
    );
    target = "";
  } catch {
    fail("client");
  }
}
async function connect() {
  if (running) return;
  running = true;
  clearTimeout(timer);
  manual.hidden = true;
  install.hidden = true;
  retry.hidden = true;
  try {
    if (step === "setup") {
      const state = await setup(fragment);
      fragment = "";
      step = state.step;
      code.textContent = state.code || "";
    }
    if (step === "reader" && !live) {
      const saved = await remembered();
      if (saved) {
        await open(saved);
        return;
      }
    }
    status.textContent =
      step === "pair"
        ? t("Looking for your computer…", "Ищем компьютер…")
        : t("Connecting…", "Подключение…");
    for (let n = 0; ; n++) {
      try {
        await hello();
        break;
      } catch (error) {
        if (step !== "pair" || error.message !== "network" || n > 20)
          throw error;
        await delay(1500);
      }
    }
    if (step === "pair") {
      let response;
      for (let n = 0; n < 3; n++) {
        try {
          response = await post("");
          break;
        } catch (e) {
          if (n === 2 || ["rejected", "limit"].includes(e.message)) throw e;
          status.textContent = t("Reconnecting…", "Восстанавливаем связь…");
          await delay(800 * (n + 1));
        }
      }
      code.textContent = (await response.json()).code;
      step = "finish";
    }
    if (step === "finish") {
      let retries = 0;
      for (;;) {
        status.textContent = t(
          "Check the code and approve this connection in Soviff on your computer.",
          "Сверьте код и подтвердите подключение в Soviff на компьютере.",
        );
        await delay(1200);
        try {
          const response = await post("/finish");
          if (response.status === 200) {
            step = "reader";
            break;
          }
          retries = 0;
        } catch (error) {
          if (["ended", "limit"].includes(error.message) || ++retries > 3)
            throw error;
          status.textContent = t("Reconnecting…", "Восстанавливаем связь…");
          await delay(750 * retries);
        }
      }
    }
    code.textContent = "";
    status.textContent = t("Opening Soviff…", "Открываем Soviff…");
    await open();
  } catch (error) {
    fail(
      Object.hasOwn(messages, error.message)
        ? error.message
        : error.name === "NotSupportedError"
          ? "unsupported"
          : "network",
    );
  } finally {
    running = false;
  }
}
retry.onclick = () => {
  if (step === "reader" && status.textContent === messages.client)
    location.reload();
  else connect();
};
window.addEventListener("online", () => {
  if (!retry.hidden) connect();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !retry.hidden) connect();
});
find("#continue").onclick = connect;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  window.soviffInstall = event;
  window.dispatchEvent(new Event("soviff-install"));
});
if (app && "serviceWorker" in navigator) {
  let updated = false;
  const controlled = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    updated = controlled;
  });
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .then((registration) => {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) return;
        const typing = [...document.querySelectorAll("textarea")].some(
          (field) => field.value,
        );
        if (updated && !typing && main.hidden) location.reload();
        else registration.update().catch(() => {});
      });
    })
    .catch(() => {});
}

if (app && fragment && apple && !standalone) {
  status.textContent = t(
    "Add Soviff to the Home Screen to stay connected and open it like an app.",
    "Добавьте Soviff на экран «Домой», чтобы вход сохранился и приложение открывалось с иконки.",
  );
  install.hidden = false;
} else connect();
