import { createRoot } from "react-dom/client";
import "./app/styles/app.css";
import { initPlatform } from "./app/platform";
import { restorePanelWidths } from "./shared/ui/PanelResize";
import { App } from "./app/App";

initPlatform();
restorePanelWidths();
createRoot(document.getElementById("root")!).render(<App />);
