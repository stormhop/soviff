import { useEffect, useState } from "react";
import { version } from "../../../package.json";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { preloadable } from "../../shared/lib/preloadable";
import { releasesUrl } from "../../shared/lib/problem-report";
import { useRouterStore } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../shared/ui/dialog";
import { useAppUpdateStore } from "./update-store";
import { announceVersion, loadWhatsNew, setWhatsNewOpen, useWhatsNew } from "./whats-new";

const ReleaseNotes = preloadable(() => import("./ReleaseNotes"));

export function WhatsNewDialog() {
  const open = useWhatsNew((s) => s.open);
  const language = useLanguage();
  const [notes, setNotes] = useState<{ language: string; text: string } | null>(null);
  const ready = notes?.language === language;
  const installed = useAppUpdateStore((s) => s.appInfo?.version);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  useEffect(() => {
    if (!installed || !settingsLoaded) return;
    if (!announceVersion(installed, !!useSettingsStore.getState().settings.onboarding?.done)) return;
    const router = useRouterStore.getState();
    if (router.route.screen === "settings") router.navigate(router.previousRoute, { replace: true });
  }, [installed, settingsLoaded]);
  useEffect(() => {
    if (!open || ready) return;
    let current = true;
    Promise.all([loadWhatsNew(language), ReleaseNotes.preload()]).then(
      ([text]) => { if (current) setNotes({ language, text }); },
      () => { if (current) setNotes({ language, text: "" }); },
    );
    return () => { current = false; };
  }, [open, ready, language]);
  return (
    <Dialog open={open && ready} onOpenChange={setWhatsNewOpen}>
      <DialogContent className="max-w-[560px]" scrollable="body" showCloseButton aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{msg("What's new in Soviff {{version}}", { version })}</DialogTitle>
        </DialogHeader>
        <DialogBody tabIndex={0} className="outline-none">
          {notes?.text
            ? <ReleaseNotes content={notes.text} />
            : <p className="text-muted-foreground">{msg("The list of changes is on GitHub.")}</p>}
        </DialogBody>
        <DialogFooter
          start={
            <a className="text-xs text-muted-foreground hover:text-foreground" href={releasesUrl} target="_blank" rel="noreferrer">
              {msg("All releases on GitHub")}
            </a>
          }
        >
          <Button size="sm" onClick={() => setWhatsNewOpen(false)}>{msg("Got it")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
