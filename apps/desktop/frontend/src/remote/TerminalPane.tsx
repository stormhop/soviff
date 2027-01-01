import { useEffect, useRef, useState } from "react";
import "@xterm/xterm/css/xterm.css";
import { remoteSocket } from "/secure.js";
import { msg } from "../shared/i18n/use-translate";
import type { Project } from "./model";

export function TerminalPane({
  terminal,
  input,
}: {
  terminal: NonNullable<Project["terminal"]>;
  input: boolean;
}) {
  const [engine, setEngine] = useState<typeof import("./terminal-engine")>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    import("./terminal-engine").then(setEngine).catch(() => setFailed(true));
  }, []);
  const host = useRef<HTMLDivElement>(null);
  const wire = useRef<ReturnType<typeof remoteSocket> | null>(null);
  const [ready, setReady] = useState(false);
  const [gap, setGap] = useState(false);
  const [ended, setEnded] = useState(false);
  const [control, ctrl] = useState(false);
  const [line, edit] = useState("");
  const [uncertain, setUncertain] = useState(false);
  useEffect(() => {
    if (!engine) return;
    const term = new engine.Terminal({
      disableStdin: true,
      scrollback: 4000,
      fontSize: 13,
      convertEol: false,
      theme: { background: "#171614", foreground: "#ece8e1" },
    });
    const fit = new engine.FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host.current!);
    fit.fit();
    let offset = 0n,
      attempt = 0,
      timer: number,
      dead = false;
    function connect() {
      if (dead || document.hidden) return;
      const socket = remoteSocket(
        "/v1/terminal?since=" +
          offset +
          "&key=" +
          encodeURIComponent(terminal.key),
      );
      wire.current = socket;
      socket.onmessage = ({ data }) => {
        if (socket !== wire.current) return;
        const frame = JSON.parse(data);
        if (frame.ready) {
          if (frame.key !== terminal.key) {
            socket.close();
            return;
          }
          setReady(true);
          attempt = 0;
          return;
        }
        if (frame.exit !== undefined) {
          dead = true;
          setEnded(true);
          setReady(false);
          return;
        }
        const bytes = Uint8Array.from(atob(frame.data), (c) => c.charCodeAt(0));
        const end = BigInt(frame.end);
        if (end <= offset) return;
        const first = end - BigInt(bytes.length);
        if (first > offset) {
          setGap(true);
          term.reset();
        }
        term.write(
          bytes.subarray(Number(first < offset ? offset - first : 0n)),
        );
        offset = end;
      };
      socket.onclose = () => {
        if (socket !== wire.current) return;
        wire.current = null;
        setReady(false);
        if (!dead && !document.hidden)
          timer = window.setTimeout(
            connect,
            Math.min(12000, 500 * 2 ** attempt++),
          );
      };
    }
    function suspend() {
      clearTimeout(timer);
      const socket = wire.current;
      wire.current = null;
      socket?.close();
      setReady(false);
    }
    function resume() {
      suspend();
      connect();
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", resume);
    connect();
    return () => {
      dead = true;
      suspend();
      observer.disconnect();
      term.dispose();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
    };
  }, [terminal.key, engine]);
  if (failed)
    return (
      <p role="alert">{msg("Terminal unavailable. Reload to try again.")}</p>
    );
  function send(value: string) {
    if (
      !ready ||
      !input ||
      !value ||
      new TextEncoder().encode(value).length > 65536
    ) {
      setUncertain(true);
      return false;
    }
    const ok = wire.current?.send(value) ?? false;
    setUncertain(!ok);
    return ok;
  }
  function submit() {
    if (
      /[\r\n]/.test(line) &&
      !window.confirm(msg("Send multiple lines to the shell?"))
    )
      return;
    if (send(line.replace(/\r?\n/g, "\r") + "\r")) edit("");
  }
  return (
    <>
      <div className="state" data-state={ready ? "completed" : "paused"}>
        {ended
          ? msg("Terminal exited")
          : ready
            ? input
              ? msg("Terminal input enabled")
              : msg("Read only")
            : msg("Reconnecting…")}{" "}
        · {terminal.title}
      </div>
      {gap && (
        <div role="status" className="offline">
          {msg("Some output is no longer in the terminal buffer.")}
        </div>
      )}
      <div className="console" ref={host} />
      {input && !ended && (
        <div className="composer">
          <div className="keys">
            <button aria-pressed={control} onClick={() => ctrl(!control)}>
              Ctrl
            </button>
            {Object.entries({
              Esc: "\x1b",
              Tab: "\t",
              "←": "\x1b[D",
              "↑": "\x1b[A",
              "↓": "\x1b[B",
              "→": "\x1b[C",
            }).map(([name, value]) => (
              <button disabled={!ready} key={name} onClick={() => send(value)}>
                {name}
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            aria-label={msg("Terminal input")}
            placeholder={msg("Terminal input")}
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={line}
            onChange={(e) => {
              const text = e.target.value;
              if (
                control &&
                text.length === line.length + 1 &&
                /^[a-z]$/i.test(text.slice(-1))
              ) {
                send(
                  String.fromCharCode(
                    text.slice(-1).toUpperCase().charCodeAt(0) - 64,
                  ),
                );
                ctrl(false);
              } else edit(text);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          {uncertain && <p>{msg("Input was not sent.")}</p>}
          <button className="primary" disabled={!ready} onClick={submit}>
            {msg("Send")}
          </button>
        </div>
      )}
    </>
  );
}
