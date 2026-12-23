import { describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { createTerminalKeyHandler, KittyKeyboardTracker } from "./keyboard";
import {
  colorSchemeReply,
  ColorSchemeTracker,
  formatXtermRgb,
  parseOsc133,
  parseOsc7Cwd,
  registerTerminalProtocols,
} from "./protocols";
import { parseFileLinks, resolveTerminalFilePath } from "./links";

describe("KittyKeyboardTracker and terminal key handler", () => {
  it("tracks push/pop/set Kitty keyboard modes across chunk boundaries", () => {
    const tracker = new KittyKeyboardTracker();
    expect(tracker.flags()).toBe(0);
    tracker.scan("\x1b[>1");
    expect(tracker.flags()).toBe(0);
    tracker.scan("u");
    expect(tracker.flags()).toBe(1);
    tracker.scan("\x1b[>5u");
    expect(tracker.flags()).toBe(5);
    tracker.scan("\x1b[<u");
    expect(tracker.flags()).toBe(1);
    tracker.scan("\x1bc");
    expect(tracker.flags()).toBe(0);
  });

  it("handles IME guard, Shift+Enter (Kitty & fallback), Russian Cmd shortcuts, and macOS navigation", () => {
    const sent: string[] = [];
    const copied: string[] = [];
    let kittyFlags = 0;
    let hasSel = false;
    let cleared = 0;
    const term = {
      hasSelection: () => hasSel,
      getSelection: () => "selected text",
      clearSelection: vi.fn(),
      clear: () => {
        cleared += 1;
      },
    } as unknown as Terminal;

    const handler = createTerminalKeyHandler({
      term,
      isMac: true,
      isImeActive: () => false,
      getKittyFlags: () => kittyFlags,
      getShortcutPolicy: () => "terminal-first",
      getOptionAsMeta: () => true,
      send: (d) => sent.push(d),
      copy: (t) => copied.push(t),
    });

    const key = (init: Partial<KeyboardEvent>) =>
      ({
        type: "keydown",
        key: "",
        code: "",
        keyCode: 0,
        isComposing: false,
        shiftKey: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        preventDefault: vi.fn(),
        ...init,
      }) as unknown as KeyboardEvent;

    // IME composing passes straight through (returns false)
    expect(handler(key({ isComposing: true, key: "a" }))).toBe(false);
    expect(handler(key({ keyCode: 229, key: "Process" }))).toBe(false);

    // Shift+Enter without Kitty -> ESC+CR
    expect(handler(key({ key: "Enter", shiftKey: true }))).toBe(false);
    expect(sent.at(-1)).toBe("\x1b\r");

    // Shift+Enter with Kitty -> CSI 13;2 u
    kittyFlags = 1;
    expect(handler(key({ key: "Enter", shiftKey: true }))).toBe(false);
    expect(sent.at(-1)).toBe("\x1b[13;2u");

    // Russian layout Cmd+C with selection copies via event.code
    hasSel = true;
    expect(handler(key({ metaKey: true, key: "с", code: "KeyC" }))).toBe(false);
    expect(copied).toEqual(["selected text"]);

    // Cmd+K clears terminal in terminal-first mode
    expect(handler(key({ metaKey: true, key: "л", code: "KeyK" }))).toBe(false);
    expect(cleared).toBe(1);

    // Cmd+Backspace & Option+Arrows
    expect(handler(key({ metaKey: true, key: "Backspace" }))).toBe(false);
    expect(handler(key({ altKey: true, key: "ArrowLeft" }))).toBe(false);
    expect(handler(key({ altKey: true, key: "ArrowRight" }))).toBe(false);
    expect(sent.slice(-3)).toEqual(["\x15", "\x1bb", "\x1bf"]);
  });
});

describe("Windows terminal clipboard keys", () => {
  function setup(isWindows = true) {
    const state = { selection: "", copied: [] as string[] };
    const handler = createTerminalKeyHandler({
      term: {
        hasSelection: () => state.selection !== "",
        getSelection: () => state.selection,
        clearSelection: () => {
          state.selection = "";
        },
      } as unknown as Terminal,
      isMac: !isWindows,
      isWindows,
      isImeActive: () => false,
      getKittyFlags: () => 0,
      getShortcutPolicy: () => "soviff-first",
      getOptionAsMeta: () => false,
      send: () => {},
      copy: (text) => state.copied.push(text),
    });
    const press = (init: Partial<KeyboardEvent>) => {
      const preventDefault = vi.fn();
      const event = { type: "keydown", key: "", ctrlKey: true, ...init, preventDefault };
      return { handled: !handler(event as unknown as KeyboardEvent), prevented: preventDefault.mock.calls.length > 0 };
    };
    return { state, press };
  }

  it("copies a selection and otherwise interrupts, in any layout", () => {
    const { state, press } = setup();
    expect(press({ code: "KeyC", key: "с" }).handled).toBe(false);
    state.selection = "text";
    expect(press({ code: "KeyC", key: "с" }).handled).toBe(true);
    expect(state.copied).toEqual(["text"]);
    expect(press({ code: "KeyC", repeat: true }).handled).toBe(true);
    press({ type: "keyup", code: "KeyC" });
    expect(press({ code: "KeyC" }).handled).toBe(false);
  });

  it("never interrupts on Ctrl+Shift+C", () => {
    const { state, press } = setup();
    expect(press({ code: "KeyC", shiftKey: true })).toEqual({ handled: true, prevented: true });
    state.selection = "text";
    press({ code: "KeyC", shiftKey: true });
    expect(state.copied).toEqual(["text"]);
  });

  it("leaves paste to the browser and ignores AltGr", () => {
    const { press } = setup();
    expect(press({ code: "KeyV" })).toEqual({ handled: true, prevented: false });
    expect(press({ code: "KeyV", shiftKey: true })).toEqual({ handled: true, prevented: false });
    expect(press({ code: "KeyV", altKey: true }).handled).toBe(false);
  });

  it("keeps Ctrl+C and Ctrl+V for the shell on macOS", () => {
    const { state, press } = setup(false);
    state.selection = "text";
    expect(press({ code: "KeyC" }).handled).toBe(false);
    expect(press({ code: "KeyV" }).handled).toBe(false);
    expect(state.copied).toEqual([]);
  });
});

describe("terminal protocols (OSC 7/10/11/52/133 & DECSET 2031)", () => {
  it("parses OSC 7, OSC 133, formats X11 RGB, and tracks DECSET 2031 across chunks", () => {
    expect(parseOsc7Cwd("file://mac.local/Users/storm/my%20repo")).toBe(
      "/Users/storm/my repo",
    );
    expect(parseOsc7Cwd("https://example.com/a")).toBeNull();
    expect(formatXtermRgb("#1a2b3c")).toBe("rgb:1a1a/2b2b/3c3c");
    expect(formatXtermRgb("rgb(255, 0, 128)")).toBe("rgb:ffff/0000/8080");
    expect(parseOsc133("A")).toEqual({ kind: "prompt-start" });
    expect(parseOsc133("D;130")).toEqual({ kind: "command-end", exitCode: 130 });

    const cs = new ColorSchemeTracker();
    cs.scan("\x1b[?20");
    expect(cs.isSubscribed()).toBe(false);
    cs.scan("31h");
    expect(cs.isSubscribed()).toBe(true);
    cs.scan("\x1b[?2031l");
    expect(cs.isSubscribed()).toBe(false);
  });

  it("suppresses OSC 10/11/52 and CSI ?996n replies during replay", () => {
    const oscHandlers = new Map<number, (data: string) => boolean>();
    let csiHandler: ((params: number[]) => boolean) | undefined;
    const term = {
      options: { theme: { foreground: "#ffffff", background: "#000000" } },
      parser: {
        registerOscHandler: (id: number, fn: (data: string) => boolean) => {
          oscHandlers.set(id, fn);
          return { dispose: () => {} };
        },
        registerCsiHandler: (_id: unknown, fn: (params: number[]) => boolean) => {
          csiHandler = fn;
          return { dispose: () => {} };
        },
      },
    } as unknown as Terminal;

    let replaying = true;
    const replies: string[] = [];
    const clips: string[] = [];
    const cwds: string[] = [];
    registerTerminalProtocols(term, {
      isReplaying: () => replaying,
      isDarkTheme: () => true,
      allowOsc52: () => true,
      sendReply: (d) => replies.push(d),
      writeClipboard: (t) => clips.push(t),
      onCwdChange: (c) => cwds.push(c),
    });

    // During replay: OSC 7 still updates CWD, but queries/clipboard are suppressed!
    oscHandlers.get(7)!("file://host/tmp/dir");
    oscHandlers.get(10)!("?");
    oscHandlers.get(11)!("?");
    oscHandlers.get(52)!("c;aGVsbG8=");
    csiHandler!([996]);
    expect(cwds).toEqual(["/tmp/dir"]);
    expect(replies).toEqual([]);
    expect(clips).toEqual([]);

    // Live mode: replies and clipboard work!
    replaying = false;
    oscHandlers.get(10)!("?");
    oscHandlers.get(11)!("?");
    oscHandlers.get(52)!("c;aGVsbG8=");
    csiHandler!([996]);
    expect(replies).toEqual([
      "\x1b]10;rgb:ffff/ffff/ffff\x1b\\",
      "\x1b]11;rgb:0000/0000/0000\x1b\\",
      colorSchemeReply(true),
    ]);
    expect(clips).toEqual(["hello"]);
  });
});

describe("terminal file link parser and CWD resolver", () => {
  it("parses :line:col, (line,col), relative paths, and ignores URLs and versions", () => {
    const line =
      "Error at ./src/app.tsx:42:7 and apps/desktop/main.go(15,3) see https://a.com/x.js v1.2.3";
    const links = parseFileLinks(line);
    expect(links.map((l) => [l.path, l.line, l.column])).toEqual([
      ["./src/app.tsx", 42, 7],
      ["apps/desktop/main.go", 15, 3],
    ]);

    expect(
      resolveTerminalFilePath("./pane.ts", "/repo", "/repo/apps/desktop/src"),
    ).toBe("apps/desktop/src/pane.ts");
    expect(
      resolveTerminalFilePath("../main.go", "/repo", "/repo/apps/desktop"),
    ).toBe("apps/main.go");
  });
});
