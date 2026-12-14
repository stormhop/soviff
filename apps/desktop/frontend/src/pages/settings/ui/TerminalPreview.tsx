import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { LigaturesAddon } from "@xterm/addon-ligatures";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { applyTerminalAppearance } from "../../../widgets/terminal-pane/appearance";
import "@xterm/xterm/css/xterm.css";

const sample = [
  "\x1b[32m❯\x1b[0m git status --short",
  "\x1b[33m M\x1b[0m README.md",
  "\x1b[31m??\x1b[0m notes.md",
  "",
  "\x1b[32m❯\x1b[0m \x1b[1mconst ready = value !== undefined;\x1b[0m",
  Array.from({ length: 8 }, (_, i) => `\x1b[${40 + i}m   `).join("") +
    "\x1b[0m",
  "\x1b[32m❯\x1b[0m ",
].join("\r\n");

export function TerminalPreview() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const term = new Terminal({ allowProposedApi: true, disableStdin: true, scrollback: 0 });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(node);
    let frame = 0;
    let ligatures: LigaturesAddon | undefined;
    function refresh() {
      if (!node) return;
      const settings = useSettingsStore.getState().settings;
      applyTerminalAppearance(term, node, settings);
      term.options.cursorInactiveStyle = term.options.cursorStyle;
      node.classList.toggle("terminal-preview-blink", settings.terminalBlink);
      const desiredHeight = Math.max(
        168,
        Math.ceil(settings.terminalSize * settings.terminalLineHeight * 10) +
          32,
      );
      node.style.height = Math.min(desiredHeight, 360) + "px";
      if (settings.terminalLigatures && !ligatures) {
        ligatures = new LigaturesAddon();
        term.loadAddon(ligatures);
      } else if (!settings.terminalLigatures && ligatures) {
        ligatures.dispose();
        ligatures = undefined;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        fit.fit();
        term.reset();
        term.write("\x1b[?1049h" + sample);
      });
    }
    const observer = new ResizeObserver(refresh);
    observer.observe(node);
    const theme = new MutationObserver(refresh);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    const stop = useSettingsStore.subscribe(refresh);
    refresh();
    return () => {
      stop();
      observer.disconnect();
      theme.disconnect();
      cancelAnimationFrame(frame);
      term.dispose();
    };
  }, []);
  return (
    <div
      className="mb-8 overflow-hidden rounded-xl border border-border shadow-xs"
      aria-label={msg("Terminal preview")}
      role="img"
    >
      <div ref={host} inert className="h-42 overflow-hidden px-4 py-3" />
    </div>
  );
}
