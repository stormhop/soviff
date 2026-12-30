import { useCallback, useEffect, useRef, type RefObject } from "react";
import { Loader2, Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import { useVoiceInput } from "../../../features/voice-input/use-voice-input";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { msg } from "../../../shared/i18n/use-translate";
import type { StartLiveText } from "./NativeChatPromptEditor";

const holdTime = 500;

export function NativeChatDictationButton({ liveTextRef, disabled, onError }: {
  liveTextRef: RefObject<StartLiveText | null>;
  disabled: boolean;
  onError: (message: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const held = useRef({ at: 0, started: false });
  const overrides = useSettingsStore((s) => s.settings.shortcutOverrides);
  const keys = "voice-input" in overrides ? overrides["voice-input"][0] : ["mod", "E"];
  const open = useCallback((onInterrupted: () => void) => liveTextRef.current?.(onInterrupted), [liveTextRef]);
  const { phase, level, start, stop, cancel } = useVoiceInput({ open, onError });
  const active = phase === "starting" || phase === "recording";
  const unavailable = !navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined";

  const toggle = useCallback(() => {
    if (disabled || unavailable || phase === "finishing") return;
    if (active) void stop();
    else void start();
  }, [active, disabled, phase, start, stop, unavailable]);

  useEffect(() => {
    const press = () => {
      if (held.current.at) return;
      const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-voice-input]")].filter((item) => item.checkVisibility());
      const focused = buttons.find((item) => item.dataset.voiceInput !== "idle")
        ?? buttons.find((item) => item.closest("[data-composer-field]")?.contains(document.activeElement)) ?? buttons[0];
      if (focused !== button.current) return;
      held.current = { at: performance.now(), started: !active };
      toggle();
    };
    const release = () => {
      const { at, started } = held.current;
      held.current = { at: 0, started: false };
      if (at && started && performance.now() - at >= holdTime) void stop();
    };
    window.addEventListener("soviff-voice-input", press);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("soviff-voice-input", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", release);
    };
  }, [active, stop, toggle]);

  useEffect(() => {
    if (phase === "idle") return;
    const intercept = (event: KeyboardEvent) => {
      if (event.key !== "Escape" && event.key !== "Enter") return;
      if (event.target !== document.body && !button.current?.closest("[data-composer-field]")?.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") cancel();
      else if (active) void stop();
    };
    window.addEventListener("keydown", intercept, true);
    return () => window.removeEventListener("keydown", intercept, true);
  }, [active, cancel, phase, stop]);

  const label = active ? msg("Stop voice input") : phase === "finishing" ? msg("Recognizing speech…") : msg("Voice input");
  const hint = unavailable ? msg("Voice input is unavailable on this computer")
    : active ? msg("Stop voice input. Esc discards the text") : msg("Voice input. Hold the keys to talk");
  return (
    <Hint label={hint} keys={unavailable ? undefined : keys?.join(",")}>
      <span className="inline-flex">
        <Button
          ref={button}
          type="button"
          data-voice-input={phase}
          variant={active ? "secondary" : "ghost"}
          size="icon-sm"
          className="relative overflow-hidden"
          aria-label={label}
          aria-description={unavailable ? hint : undefined}
          aria-pressed={active}
          aria-busy={phase === "finishing" || undefined}
          disabled={disabled || unavailable || phase === "finishing"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggle}
        >
          {active && (
            <span aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-destructive/30 transition-[height] duration-75" style={{ height: `${Math.round(level * 100)}%` }} />
          )}
          {phase === "finishing" || phase === "starting" ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            : active ? <Square className="relative size-3.5 fill-current text-destructive" /> : <Mic className="size-4" />}
        </Button>
      </span>
    </Hint>
  );
}
