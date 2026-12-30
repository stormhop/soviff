import { useCallback, useEffect, useRef, useState } from "react";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import type { Capture } from "./capture";
import type { DictationSession } from "./dictation-session";

export type LiveTarget = { update: (text: string) => void; finish: (text: string) => void; discard: () => void };
export type VoicePhase = "idle" | "starting" | "recording" | "finishing";
type Run = { session: DictationSession; target: LiveTarget; replace: (text: string) => string; capture?: Capture };

export function useVoiceInput({ open, onError }: { open: (onInterrupted: () => void) => LiveTarget | undefined; onError: (message: string) => void }) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [level, setLevel] = useState(0);
  const run = useRef<Run | undefined>(undefined);
  const loading = useRef(false);

  const end = useCallback((current: Run) => {
    current.capture?.stop();
    if (run.current !== current) return false;
    run.current = undefined;
    setPhase("idle");
    setLevel(0);
    return true;
  }, []);

  const cancel = useCallback(() => {
    const current = run.current;
    if (!current || !end(current)) return;
    current.session.cancel();
    current.target.discard();
  }, [end]);

  const stop = useCallback(async () => {
    const current = run.current;
    if (!current) return;
    current.capture?.stop();
    setPhase("finishing");
    setLevel(0);
    const text = await current.session.finish();
    if (run.current !== current) return;
    current.target.finish(current.replace(text));
    end(current);
  }, [end]);

  const start = useCallback(async () => {
    if (run.current || loading.current) return;
    loading.current = true;
    const context = new AudioContext();
    void context.resume().catch(() => undefined);
    const recording = await import("./recording").finally(() => { loading.current = false; });
    const { startCapture, DictationSession, applyReplacements, parseWords } = recording;
    const { voiceMicrophone, voiceLanguage, voiceWords } = useSettingsStore.getState().settings;
    const language = voiceLanguage === "app" ? currentLanguage() : voiceLanguage;
    const { replacements, terms } = parseWords(voiceWords, language);
    const replace = (text: string) => applyReplacements(text, replacements);
    const target = open(() => {
      current.session.cancel();
      end(current);
    });
    if (!target) return void context.close();
    const fail = (error: unknown) => {
      if (!end(current)) return;
      current.session.cancel();
      current.target.finish(replace(current.session.text));
      onError(msg(error instanceof Error ? error.message : String(error)));
    };
    const current: Run = { target, replace, session: new DictationSession({ language, terms, onText: (text) => target.update(replace(text)), onError: fail }) };
    run.current = current;
    setPhase("starting");
    try {
      const capture = await startCapture({
        context,
        microphone: voiceMicrophone,
        onSamples: (samples) => current.session.push(samples),
        onLevel: setLevel,
        onLost: () => fail(new Error(msg("The microphone was disconnected."))),
      });
      current.capture = capture;
      if (run.current !== current) capture.stop();
      else setPhase((value) => (value === "starting" ? "recording" : value));
    } catch (error) {
      fail(error);
    }
  }, [end, onError, open]);

  useEffect(() => cancel, [cancel]);
  return { phase, level, start, stop, cancel };
}
