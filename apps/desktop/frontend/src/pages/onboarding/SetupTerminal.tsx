import { msg } from "../../shared/i18n/use-translate";
import { lazy, Suspense, useMemo, useState } from "react";
import { makeTab } from "../../entities/workspace-layout/model/tabs-store";
import { api } from "../../shared/api/client";
import { Dialog, DialogContent, DialogTitle } from "../../shared/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui/tabs";
const TerminalPane = lazy(
  () => import("../../widgets/terminal-pane/TerminalPane"),
);
export type SetupSession = { id: string; title: string };
export function SetupTerminal({
  session,
  close,
  onExit,
}: {
  session: SetupSession;
  close: () => void;
  onExit?: (code: number) => void;
}) {
  const tab = useMemo(
    () => makeTab("onboarding", "setup", "terminal", session.id, session.title),
    [session],
  );
  const [message, setMessage] = useState(""),
    [code, setCode] = useState<number | null>(null);
  async function dismiss() {
    try {
      await api("pty/close", { id: session.id });
      close();
    } catch (error) {
      setMessage(String(error));
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) void dismiss();
      }}
    >
      <DialogContent size="form" showCloseButton aria-describedby={undefined}>
        <DialogTitle>{session.title}</DialogTitle>
        <Tabs defaultValue="terminal">
          <TabsList>
            <TabsTrigger value="terminal">{msg("Terminal")}</TabsTrigger>
            <TabsTrigger value="details">{msg("Session")}</TabsTrigger>
          </TabsList>
          <TabsContent
            value="terminal"
            forceMount
            className="ob-terminal data-[state=inactive]:hidden"
          >
            <Suspense fallback={null}>
              <TerminalPane
                tab={tab}
                focused
                attached
                onExit={(value) => {
                  setCode(value);
                  onExit?.(value);
                }}
              />
            </Suspense>
          </TabsContent>
          <TabsContent value="details">
            {code === null
              ? msg("Running. Closing this tab stops the process.")
              : msg("Exited with code ") + code}
          </TabsContent>
        </Tabs>
        {message && <p role="alert">{message}</p>}
      </DialogContent>
    </Dialog>
  );
}
