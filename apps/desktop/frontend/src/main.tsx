import { createRoot } from "react-dom/client";
import "./app/styles/main.css";
import "./app/styles/base.css";
import "./shared/ui/controls.css";
import { initPlatform } from "./app/platform";
import { initWebKit } from "./app/webkit";
import { App } from "./app/App";
import { AppErrorBoundary } from "./app/AppErrorBoundary";
import { initExternalLinks } from "./shared/lib/external-links";
import { initErrorLog } from "./shared/lib/problem-report";

initPlatform();
initWebKit();
initErrorLog();
initExternalLinks();
document.addEventListener(
  "focusin",
  (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (
        el instanceof HTMLInputElement &&
        (el.type === "checkbox" || el.type === "range" || el.type === "radio")
      ) {
        return;
      }
      el.spellcheck = false;
      el.setAttribute("autocorrect", "off");
      el.setAttribute("autocapitalize", "off");
      el.setAttribute("autocomplete", "off");
    }
  },
  true,
);
createRoot(document.getElementById("root")!).render(<AppErrorBoundary><App /></AppErrorBoundary>);
