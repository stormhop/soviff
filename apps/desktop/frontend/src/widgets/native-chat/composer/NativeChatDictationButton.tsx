import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Mic, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/Hint";
import { nativeWindow, osPlatform } from "../../../app/platform";
import { api } from "../../../shared/api/client";

type SpeechResult = { transcript: string };
type SpeechRecognitionResult = {
  isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechResult;
};
type SpeechRecognitionResultList = {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResult;
};
type SpeechRecognitionEvent = { resultIndex: number; results: SpeechRecognitionResultList };
type SpeechRecognitionErrorEvent = { error: string };
type SpeechRecognitionInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function speechRecognitionConstructor(): SpeechRecognitionConstructor | undefined {
  const browserWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
}

function speechErrorMessage(error: string) {
  if (error === "not-allowed" || error === "service-not-allowed")
    return msg("Microphone access was denied. Allow microphone access and try again.");
  if (error === "audio-capture") return msg("No microphone is available.");
  if (error === "network") return msg("Speech recognition could not connect.");
  if (error === "no-speech") return msg("No speech was recognized.");
  return msg("Speech recognition stopped unexpectedly.");
}

export function NativeChatDictationButton({
  inputRef,
  insertTextRef,
  disabled,
  onError,
}: {
  inputRef: RefObject<HTMLElement | null>;
  insertTextRef: RefObject<((text: string) => boolean) | null>;
  disabled: boolean;
  onError: (message: string) => void;
}) {
  const [active, setActive] = useState(false);
  const recognition = useRef<SpeechRecognitionInstance | null>(null);
  const native = nativeWindow && (osPlatform === "mac" || osPlatform === "win");
  const SpeechRecognition = native ? undefined : speechRecognitionConstructor();
  const unavailable = !native && !SpeechRecognition;
  const [starting, setStarting] = useState(false);

  useEffect(
    () => () => {
      const current = recognition.current;
      recognition.current = null;
      if (current) {
        current.onresult = null;
        current.onend = null;
        current.onerror = null;
        current.abort();
      }
    },
    [],
  );

  async function toggle() {
    if (recognition.current) {
      recognition.current.stop();
      return;
    }
    inputRef.current?.focus();
    if (SpeechRecognition) {
      const current = new SpeechRecognition();
      current.continuous = true;
      current.interimResults = false;
      current.lang = navigator.language || "en-US";
      current.onresult = (event) => {
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          if (result.isFinal) insertTextRef.current?.(result[0].transcript);
        }
      };
      current.onerror = (event) => {
        if (recognition.current !== current) return;
        recognition.current = null;
        setActive(false);
        onError(speechErrorMessage(event.error));
      };
      current.onend = () => {
        if (recognition.current !== current) return;
        recognition.current = null;
        setActive(false);
      };
      try {
        recognition.current = current;
        current.start();
        setActive(true);
      } catch (error) {
        recognition.current = null;
        setActive(false);
        onError(error instanceof Error ? error.message : msg("Could not start speech recognition."));
      }
      return;
    }
    if (!native || starting) return;
    setStarting(true);
    try {
      await api("system/dictation/start");
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  }

  const label = active ? msg("Stop dictation") : msg("Start dictation");
  const hint = unavailable
    ? msg("Dictation is unavailable in this browser")
    : native
      ? msg(osPlatform === "win" ? "Start Windows voice typing" : "Start macOS Dictation")
      : label;
  return (
    <Hint label={hint}>
      <span className="inline-flex">
        <Button
          type="button"
          variant={active ? "secondary" : "ghost"}
          size="icon-sm"
          aria-label={label}
          aria-description={unavailable ? hint : undefined}
          aria-pressed={active}
          disabled={disabled || unavailable || starting}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void toggle()}
        >
          {active ? <Square className="size-3.5 fill-current" /> : <Mic className="size-4" />}
        </Button>
      </span>
    </Hint>
  );
}
