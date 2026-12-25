import { lazy, Suspense, useEffect, useState } from "react";
import { version } from "../../../package.json";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { releasesUrl } from "../../shared/lib/problem-report";
import { useRouterStore } from "../../shared/router/hash-router";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../../shared/ui/dialog";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { useAppUpdateStore } from "./update-store";
import { announceVersion, loadWhatsNew, setWhatsNewOpen, useWhatsNew } from "./whats-new";

const ReleaseNotes = lazy(() => import("./ReleaseNotes"));

function Notes() {
  const language = useLanguage();
  const [content, setContent] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    loadWhatsNew(language).then(
      (text) => { if (current) setContent(text); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [language]);
  if (failed) return <p className="text-muted-foreground">{msg("The list of changes is on GitHub.")}</p>;
  const pending = <SkeletonRows rows={8} />;
  return content ? <Suspense fallback={pending}><ReleaseNotes content={content} /></Suspense> : pending;
}

export function WhatsNewDialog() {
  const open = useWhatsNew((s) => s.open);
  const installed = useAppUpdateStore((s) => s.appInfo?.version);
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  useEffect(() => {
    if (!installed || !settingsLoaded) return;
    if (!announceVersion(installed, !!useSettingsStore.getState().settings.onboarding?.done)) return;
    const router = useRouterStore.getState();
    if (router.route.screen === "settings") router.navigate(router.previousRoute, { replace: true });
  }, [installed, settingsLoaded]);
  return (
    <Dialog open={open} onOpenChange={setWhatsNewOpen}>
      <DialogContent className="max-w-[560px]" scrollable="body" showCloseButton aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{msg("What's new in Soviff {{version}}", { version })}</DialogTitle>
        </DialogHeader>
        <DialogBody tabIndex={0} className="outline-none"><Notes /></DialogBody>
        <DialogFooter
          start={
            <a className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" href={releasesUrl} target="_blank" rel="noreferrer">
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
