import { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { osPlatform } from "../../app/platform";
import { getPane } from "./pane";

type Move = {
  provider: string;
  pid: number;
  account: string;
  resumable: boolean;
};
type TerminalInfo = { id: string; exited: boolean; accountSwitch?: Move };

export function idleAgentScreen(provider: string, lines: string[]) {
  const footer = lines
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-8);
  if (
    footer.some((line) =>
      /esc to (cancel|interrupt)|^[\u2800-\u28ff]/i.test(line),
    )
  )
    return false;
  const caret =
    provider === "antigravity" ? /^>(?:\s+[a-z-]+\s+mode:.*)?$/i : /^❯$/;
  return footer.some(
    (line, i) =>
      caret.test(line) &&
      i > 0 &&
      /^[─━]{8,}$/.test(footer[i - 1]) &&
      /^[─━]{8,}$/.test(footer[i + 1] ?? ""),
  );
}

export function TerminalAccountSwitch({
  id,
  workspaceId,
  onRestart,
}: {
  id: string;
  workspaceId: string;
  onRestart: () => void;
}) {
  const [move, setMove] = useState<Move>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let seq = 0;
    async function read() {
      const current = ++seq;
      try {
        const list = await api<TerminalInfo[]>("pty/list", { workspaceId });
        if (current !== seq) return;
        const next = list.find(
          (info) => info.id === id && !info.exited,
        )?.accountSwitch;
        setMove(next);
        setError("");
        if (!next?.resumable) return;
        const pane = getPane(id, workspaceId);
        const b = pane.term.buffer.active;
        const rows = Array.from(
          { length: pane.term.rows },
          (_, n) => b.getLine(b.baseY + n)?.translateToString(true) || "",
        );
        if (!idleAgentScreen(next.provider, rows) || pane.renderedOffset === 0)
          return;
        await api("pty/resume-with-account", {
          id,
          expectedPid: next.pid,
          accountId: next.account,
          observedOffset: pane.renderedOffset,
        });
        if (current === seq) setMove(undefined);
      } catch {
        return;
      }
    }
    const updated = (e: Event) => {
      if ((e as CustomEvent).detail?.id === id) void read();
    };
    void read();
    window.addEventListener("pty.account-switch", updated);
    window.addEventListener("pty.exited", updated);
    return () => {
      seq++;
      window.removeEventListener("pty.account-switch", updated);
      window.removeEventListener("pty.exited", updated);
    };
  }, [id, workspaceId]);
  if (!move) return null;
  async function restart() {
    if (!move) return;
    setBusy(true);
    try {
      await api("pty/resume-with-account", {
        id,
        expectedPid: move.pid,
        accountId: move.account,
      });
      setMove(undefined);
      if (osPlatform === "win") onRestart();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      role="status"
      className="absolute inset-x-2 top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm"
    >
      <span>
        {error || msg(move.resumable ? "This terminal is using the previous account." : "This terminal is using the previous account. Restarting starts a new conversation.")}
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => void restart()}
      >
        {msg("Restart on the selected account")}
      </Button>
    </div>
  );
}
