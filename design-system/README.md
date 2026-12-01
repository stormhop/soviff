# Hunklo design system

An interactive prototype of the whole app: agent harness and Git diff review in one window. No build step, no dependencies.

```bash
python3 -m http.server 7431 --directory design-system
```

Open http://127.0.0.1:7431. The strip above the window switches screen, OS, theme, window state and width, and shows drag regions.

| File | What |
|---|---|
| `tokens.css` | Colors (dark and light), type scale, spacing, radii, layout widths |
| `app.css` | Components and layout |
| `data.js` | Mock projects, threads, timelines, patches, providers, rules |
| `app.js` | State, rendering, agent simulation, diff engine, shortcuts |

## Deep links

Any state can be opened from the URL hash, e.g.
`#os=win&screen=review&theme=light`, `#thread=t6`, `#pop=model`, `#palette=`, `#screen=settings&tab=permissions`, `#os=gnome&gnome=left-all`, `#os=kde&frame=system`, `#width=960`, `#drag=1`.

## Layout

```
┌ sidebar ─────────┬ thread ─────────────────────────┬ changes ──────────────┐
│ ● ● ●  ◫      ✎  │ project / title  branch   …  ±  │ Changes Terminal  ⤢ ⋯ │  ← each column owns its header
│ New thread       │                                 │ scope   Unified Split │
│ Search      ⌘K   │  timeline                       │ files                 │
│ Review      5    │   user · thinking · tools ·     │ stacked file diffs    │
│ Needs you   2    │   plan · approval · summary     │  stage / discard /    │
│                  │                                 │  comment per hunk     │
│ projects         │  ┌ run strip ────────────────┐  │                       │
│  threads + state │  │ composer                  │  │                       │
│ usage · settings │  │ + model effort mode wt lim│  │ n comments → agent    │
└──────────────────┴──┴───────────────────────────┴──┴───────────────────────┘
```

- **Workspace**: sidebar with projects and threads, thread timeline with composer, changes panel. The panel turns into an overlay when the thread column would drop below 440 px.
- **Review**: file tree with stage boxes and viewed progress, split or unified diff with inline edit, comments, hunk staging and discard (undoable), commit panel with branch status, message drafting, commit and push.
- **Settings**: providers, harness defaults (effort, limits, compaction, fallback, checkpoints), permissions (modes and allow/deny rules), appearance, keyboard, instructions and MCP, Git.
- **Welcome**: open folder, recent projects, agent readiness.
- **Spec**: window chrome rules per OS, tokens, components.

## Window chrome

There is no single title bar. Each column has a header of height `--tb-h`, and window controls sit on top of the first or last column. `--reserve-l` and `--reserve-r` pad only the first and last visible header.

| OS | Header | Controls | Reserve |
|---|---|---|---|
| macOS | 46 px, hidden inset | Traffic lights, native menu bar | 76 px left, 0 in full screen |
| Windows 11 | 40 px, frameless | Caption buttons 46×40, Snap Layouts on maximize hover, app menu in the logo button | 138 px right |
| GNOME | 46 px header bar | Close only, or all three, left or right per `gtk-decoration-layout` | 46 or 104 px |
| KDE Plasma | 38 px | Breeze buttons; prefers server-side decorations | 100 px right, 0 with system frame |

- Empty header space drags the window (`--wails-draggable: drag`); every control is `no-drag`. Double-click maximizes.
- On macOS the sidebar toggle stays right after the traffic lights whether the sidebar is open or not.
- No close (✕) buttons in the last column header: they would sit next to the window's own close button on Windows and Linux. Panels close from the toggle that opened them.
- The thread header collapses in order: search field → icon and branch chip (900 px), project crumb and run pill (680), editor button (520). Title and the changes toggle never hide.
- Shortcut hints are rendered per platform: `⌘K` on macOS, `Ctrl+K` elsewhere.

## Interaction principles

- An agent that needs you is visible everywhere: amber dot in the sidebar, `Needs you` counter, header pill, run strip, and `Enter` / `Esc` on the approval card.
- Messages typed while the agent is busy are queued and sent when the step finishes.
- Every harness control is one click from the composer: model, effort, approval mode, worktree, limits, context window.
- Review comments go back to the agent in one action from the diff panel, the review screen or the composer attach menu.
- Destructive Git actions are undoable (discard goes to a checkpoint) instead of asking for confirmation; removing a worktree still asks.
- Popovers and menus follow the native tooltip rule: no `title` attributes, custom tooltips with shortcuts.
