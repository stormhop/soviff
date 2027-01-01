import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, Mic, Square, X } from "lucide-react";
import { currentLanguage } from "../shared/i18n/language";
import { msg } from "../shared/i18n/use-translate";
import { OptionList, Sheet, keepFocus } from "./ui";

const storage = "soviff.voice-language";
const languages = [
  { id: "ru", name: "Русский" },
  { id: "en", name: "English" },
  { id: "uk", name: "Українська" },
];

function savedLanguage() {
  try {
    return localStorage.getItem(storage) || currentLanguage();
  } catch {
    return currentLanguage();
  }
}

export const canDictate = () =>
  document.documentElement.hasAttribute("data-app") &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof AudioWorkletNode !== "undefined" &&
  "caches" in window;

type Run = {
  before: string;
  recording?: ReturnType<(typeof import("./voice"))["listen"]>;
};
type Phase = "idle" | "starting" | "recording" | "finishing";

export function joinSpeech(before: string, speech: string) {
  if (!speech) return before;
  return before + (before && !/\s$/.test(before) ? " " : "") + speech;
}

export function useDictation(text: string, change: (text: string) => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const [language, setLanguage] = useState(savedLanguage);
  const [setup, setSetup] = useState(false);
  const [problem, setProblem] = useState("");
  const latest = useRef({ text, change });
  latest.current = { text, change };
  const run = useRef<Run>(undefined);

  const cancel = useCallback((restore = false) => {
    const current = run.current;
    if (!current) return;
    run.current = undefined;
    current.recording?.cancel();
    if (restore) latest.current.change(current.before);
    setPhase("idle");
    setLevel(0);
  }, []);

  const stop = useCallback(async () => {
    const current = run.current;
    if (!current) return;
    if (!current.recording) return cancel();
    setPhase("finishing");
    setLevel(0);
    const speech = await current.recording.finish();
    if (run.current !== current) return;
    run.current = undefined;
    latest.current.change(joinSpeech(current.before, speech));
    setPhase("idle");
  }, [cancel]);

  async function start() {
    if (run.current) return;
    setProblem("");
    const context = new AudioContext();
    void context.resume().catch(() => undefined);
    const current: Run = { before: latest.current.text };
    run.current = current;
    setPhase("starting");
    const fail = (error: unknown) => {
      if (run.current !== current) return;
      run.current = undefined;
      setPhase("idle");
      setLevel(0);
      setProblem(
        error instanceof Error && error.message === "lost"
          ? msg("The microphone was disconnected.")
          : error instanceof Error && error.message
            ? error.message
            : msg("Voice input stopped. Try again."),
      );
    };
    try {
      const voice = await import("./voice");
      const ready = await voice.speechDownloaded();
      if (run.current !== current) return void context.close();
      if (!ready) {
        void context.close();
        run.current = undefined;
        setPhase("idle");
        setSetup(true);
        return;
      }
      current.recording = voice.listen({
        context,
        language,
        onText: (speech) => {
          if (run.current === current)
            latest.current.change(joinSpeech(current.before, speech));
        },
        onLevel: setLevel,
        onError: fail,
      });
      await current.recording.started;
      if (run.current === current)
        setPhase((value) => (value === "starting" ? "recording" : value));
    } catch (error) {
      if (context.state !== "closed") void context.close();
      fail(error);
    }
  }

  useEffect(() => {
    const hide = () => {
      if (document.hidden) void stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      cancel();
    };
  }, [cancel, stop]);

  return {
    phase,
    level,
    language,
    problem,
    setup,
    active: phase !== "idle",
    start,
    stop,
    discard: () => cancel(true),
    open: () => {
      cancel(true);
      setSetup(true);
    },
    close: () => setSetup(false),
    choose: (id: string) => {
      setLanguage(id);
      try {
        localStorage.setItem(storage, id);
      } catch {}
    },
  };
}
type Dictation = ReturnType<typeof useDictation>;

export function DictationButton({
  state,
  disabled,
}: {
  state: Dictation;
  disabled?: boolean;
}) {
  if (!canDictate()) return null;
  const listening = state.phase === "starting" || state.phase === "recording";
  return (
    <button
      type="button"
      className="microphone"
      data-phase={state.phase}
      aria-label={listening ? msg("Stop voice input") : msg("Voice input")}
      aria-pressed={listening}
      disabled={disabled || state.phase === "finishing"}
      onMouseDown={keepFocus}
      onClick={() => void (listening ? state.stop() : state.start())}
    >
      {state.phase === "finishing" || state.phase === "starting" ? (
        <Loader2 size={19} className="spin" />
      ) : listening ? (
        <Square size={14} fill="currentColor" />
      ) : (
        <Mic size={20} />
      )}
    </button>
  );
}

export function DictationStatus({ state }: { state: Dictation }) {
  return (
    <>
      {state.active && (
        <div className="listening" role="status">
          <span
            className="level"
            aria-hidden="true"
            style={{ transform: `scale(${0.5 + state.level * 0.9})` }}
          />
          <span className="clip">
            {state.phase === "finishing"
              ? msg("Recognizing speech…")
              : state.phase === "starting"
                ? msg("Turning on the microphone…")
                : msg("Listening…")}
          </span>
          <button
            type="button"
            className="text-button"
            onMouseDown={keepFocus}
            onClick={state.open}
          >
            {languages.find(({ id }) => id === state.language)?.name}
          </button>
          <button
            type="button"
            className="icon"
            aria-label={msg("Discard recording")}
            onMouseDown={keepFocus}
            onClick={state.discard}
          >
            <X size={18} />
          </button>
        </div>
      )}
      {state.problem && (
        <p className="field-note" role="alert">
          {state.problem}
        </p>
      )}
      {state.setup && <DictationSetup state={state} />}
    </>
  );
}

function DictationSetup({ state }: { state: Dictation }) {
  const [ready, setReady] = useState<boolean>();
  const [share, setShare] = useState<number>();
  const [failed, setFailed] = useState(false);
  const controller = useRef<AbortController>(undefined);
  useEffect(() => {
    let open = true;
    void import("./voice")
      .then((voice) => voice.speechDownloaded())
      .catch(() => false)
      .then((value) => {
        if (open) setReady(value);
      });
    return () => {
      open = false;
      controller.current?.abort();
    };
  }, []);
  async function download() {
    const abort = new AbortController();
    controller.current = abort;
    setFailed(false);
    setShare(0);
    try {
      const voice = await import("./voice");
      await voice.downloadSpeech(setShare, abort.signal);
      if (!abort.signal.aborted) setReady(true);
    } catch {
      if (!abort.signal.aborted) setFailed(true);
    } finally {
      if (!abort.signal.aborted) setShare(undefined);
    }
  }
  return (
    <Sheet title={msg("Voice input")} close={state.close}>
      <p>
        {msg(
          "Speech is recognized on this phone. Audio is not sent to the computer or the internet.",
        )}
      </p>
      <h3>{msg("Speech language")}</h3>
      <OptionList
        label={msg("Speech language")}
        options={languages}
        value={state.language}
        change={state.choose}
      />
      {failed && (
        <p className="field-note" role="alert">
          {msg("Could not download the model. Check the connection.")}
        </p>
      )}
      {ready === false && share === undefined && (
        <button className="primary" onClick={() => void download()}>
          <Download size={18} />
          {msg("Download the model, 36 MB")}
        </button>
      )}
      {share !== undefined && (
        <p className="download" role="status">
          <progress max={1} value={share} aria-label={msg("Downloading…")} />
          <span>{Math.round(share * 100)}%</span>
        </p>
      )}
      {ready && share === undefined && (
        <button className="primary" onClick={state.close}>
          {msg("Done")}
        </button>
      )}
    </Sheet>
  );
}
