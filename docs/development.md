# Development

## Build and run

**Prerequisites**

- Go 1.26.11 or later (pinned by `toolchain` in `go.work`)
- Node.js 22.12+
- Xcode Command Line Tools

### macOS

**Dev mode** with Vite hot reload and background Go rebuilds:

```bash
git clone https://github.com/stormhop/tovvu
cd tovvu/apps/desktop/frontend && npm ci && cd ../../..
make dev
```

A new Go build is applied when you quit the dev app with ⌘Q. Use `PORT=5177 make dev` to pick another frontend port.

**Production build**, signed ad hoc:

```bash
make build
make run
```

The app is written to `apps/desktop/build/bin/Tovvu.app`.

The Command Line Tools build includes `icon.icns`. With Xcode 26 or later selected, the build also compiles the layered macOS icon into `Assets.car`. Release builds require both. Run `make web-install` once for the image tools. After changing the SVG sources in `apps/desktop/packaging`, run `make brand-assets`, `make macos-icon`, `make windows-icon` and `make remote-icons` in order. The macOS export adds transparent padding to the legacy icon. Icon Composer uses a separate ibex layer.

| During development                              | Command                                                    |
|-------------------------------------------------|------------------------------------------------------------|
| The API without Wails, for a browser            | `make preview` (opens on `http://127.0.0.1:7421`)          |
| Preview with demo projects                      | `cd apps/desktop && go run ./cmd/preview -fixture demo` |
| TypeScript types from Go models                 | `make types`                                               |
| Remove build output                             | `make clean`                                               |

## Experimental remote access

Release builds download the connector on the first start, about 10 MB. It is a small program in `apps/connector` built on the pinned [cloudflared](https://github.com/cloudflare/cloudflared) module. Each release carries `tovvu-connector-<version>-<os>-<arch>.gz` with a minisign signature made by the update key. Tovvu checks the signature and the asset name in its trusted comment, unpacks the file into `connector` in the data directory and removes older copies. A release with the same `connectorVersion` reuses the installed file.

Development builds never download it. Run `make connector` once to build it into `apps/desktop/build/connector`. Without it Tovvu falls back to `tovvu-connector` or `cloudflared` on PATH. Raise `connectorVersion` in `internal/remote/install.go` with every change to `apps/connector` or its dependencies. Run its tests with `cd apps/connector && GOWORK=off go test -race ./...`.

Host names are resolved by the system. Go sends the remaining SRV and TXT lookups straight to the server in `/etc/resolv.conf`, which is often unreachable behind a VPN. The connector sends them over TCP and UDP and, after 300 ms, also to 1.1.1.1 and 8.8.8.8, and takes the first valid answer. Those queries only contain Cloudflare host names.

Start Tovvu normally. Open Settings → Remote access and choose **Start Cloudflare tunnel**. No Remote port opens until you start sharing. Tovvu starts a dedicated loopback listener and a temporary [Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) over HTTP/2. Keep the computer awake and Tovvu running. Use this experimental mode with test projects. The provider can replace the web client if it also serves its files.

The tunnel starts with Tovvu while remote access is on and restarts itself after a failure. Starting usually takes 10 to 20 seconds after the download. Tovvu waits until the tunnel is registered, then checks the temporary HTTPS address against a random value from the current listener and refuses redirects. Before an address is issued a failed connector is retried twice. Later failures are retried with a growing pause, or after 20 minutes when Cloudflare limits new addresses. Turning access off closes the listener and sockets but keeps paired devices. A separate supervisor monitors the parent pipe so that the managed process also exits if the desktop dies. Existing cloudflared services are left alone.

Choose **Entire app** or one project. The app grant includes current and future visible projects, multi-repository tasks and chats without a project. Devices paired to one project keep that restriction.

Choose **Show QR code**. It points to the phone client at `https://tovvu.relayclient.dev`, so it does not wait for the tunnel. The code works once and expires in ten minutes. Once the phone shows six digits, the desktop has three minutes to approve the matching code and the phone another minute to finish. Reject unexpected requests. A device stays connected until it is revoked or unused for 30 days. Tovvu remembers up to eight devices.

On an iPhone the browser and the Home Screen app have separate storage. The client therefore asks to add Tovvu to the Home Screen before the code is used, and the installed app scans the same code. Other phones pair first and offer installation afterwards.

If the phone reports an incomplete link, choose **Copy pairing link** on the desktop while the code is visible. Paste the entire link into the field on the phone or open it directly in Safari or Chrome. Treat it as a secret. The field only accepts links for that client origin. Refreshing a tab while a code is visible resumes approval when session storage is available. If a browser already claimed the invitation, deny the request before issuing a new code.

### Encrypted transport and client trust

The QR fragment contains `v5.` followed by a random 256-bit secret in base64url. If the tunnel is already ready, a second field carries its address. The browser removes the fragment and exchanges authenticated messages with the desktop. Pairing rotates the secret on claim and again after approval. For 45 seconds the desktop can return the same response to a fresh authenticated retry for the same pairing step and browser attempt. Keep the QR private. The browser imports the secret as a non-extractable key in IndexedDB. The desktop keeps device secrets in the system secret store.

Application messages use Web Crypto and Go crypto with HKDF-SHA-256 and AES-256-GCM. Each request or stream uses a fresh 32-byte random salt. Key derivation includes the outer endpoint and does not depend on the tunnel address. Request, response and terminal input nonces use separate counter ranges. The desktop checks the authenticated boot identifier, time window and salt reuse. The proxy sees transport metadata, including endpoints, a session key fingerprint, sizes, timing and IP addresses. The protocol is experimental, has no independent audit and does not provide forward secrecy against a later compromise of a device secret.

### Finding the computer

A Quick Tunnel gets a new address on every start. For each device and open invitation Tovvu leaves an encrypted note with the current address on the public Nostr relays listed in `internal/remote/relays.json`. The note is an addressable event of kind 31893. The signing key, mailbox name and AES-256-GCM key are derived from the device secret, so relays see only ciphertext, timing and IP addresses. Notes are replaced when the address changes, refreshed every 12 hours and expire after a week. The phone tries its last address, then reads the newest note. A reply only counts if the desktop can decrypt the request. `TOVVU_REMOTE_RELAYS` replaces the list for tests.

The public listener accepts encrypted requests at `/v2/box` and `/v2/action`, plus encrypted sockets at `/v2/stream`. The time and boot handshake at `/v2/hello` and readiness probe at `/v1/health` are public. The other v1 paths below describe the inner protocol. Direct requests to those paths are blocked. The client stores its temporary key in session storage. The listener limits pairing submissions to 12 per minute, requests to 600 per minute, sessions to eight and active sockets to four per session.

**Phone client.** `make remote-site OUT=../tovvu-remote` builds the client into a checkout of [tovvu-remote](https://github.com/stormhop/tovvu-remote), which GitHub Pages serves at `tovvu.relayclient.dev`. The script adds a strict content security policy for tunnel addresses and relays and a service worker that keeps the client available offline and applies a new version on the next launch. Review, commit and push the result to publish it. Publish the client before a desktop release that changes the protocol version in `secure.go` and `secure.js`. Whoever controls that address can change the client, so use it for nothing else. Set `TOVVU_REMOTE_CLIENT_ORIGIN` to another HTTPS origin to test a different client, or to `tunnel` to serve the client through the tunnel itself. In that mode the proxy could replace the code and the address is lost on restart.

### Stable address and devices

Use an operator-managed [named Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/) with your own account and domain, or a compatible HTTPS/WSS reverse proxy. Publish only the Remote loopback listener. Preserve the Host and Origin headers, WebSocket upgrade and CORS preflight. Do not forward the desktop API, development server or daemon socket. Cloudflare Quick Tunnels are for development, offer temporary addresses and cannot restore devices after an address change.

An example for an already built macOS development bundle follows. Replace both example domains and configure the proxy to forward the relay hostname to `http://127.0.0.1:17864`. The independent client hostname must serve the static files described above.

```sh
TOVVU_REMOTE_ORIGIN=https://relay.example.org \
TOVVU_REMOTE_CLIENT_ORIGIN=https://client.example.net \
TOVVU_REMOTE_PORT=17864 \
"apps/desktop/build/bin/Tovvu Dev.app/Contents/MacOS/tovvu-desktop" --remote
```

With a fixed port and manual HTTPS origin, paired devices are also kept after a restart. Launching with `--remote` alone starts a local listener without a public endpoint.

Run `make smoke SPEC=remote-typing` for typing during a reply with a simulated on-screen keyboard, model choice and drafts. Run `make smoke SPEC=remote-pwa` for the offline shell, automatic update and iPhone install steps. Run `make smoke SPEC=remote-app` for the whole-app flow, link recovery, cross-project navigation, task worktrees, new projects and chats without a project. Run `make smoke SPEC=remote-pairing` for one project with the root development dependencies installed in an isolated preview. The fixture uses a temporary local TLS endpoint. Pass `BROWSER=webkit` to exercise WebKit. Only set `TOVVU_REMOTE_LIVE_TEST=1` for an intentional public test with an isolated sample project. It enables the live variant of the pairing smoke and the `TestQuickTunnelLive` Go test.

The release workflow builds the connector for macOS and Windows on both architectures with `scripts/build-connectors.sh` and publishes the cloudflared license next to it.

The v1 read contract accepts a project ID and thread ID as `project` and `thread`. The store verifies ownership through the workspace. A single-project grant excludes projectless chats and tasks. A desktop-approved application session uses `@app` as its grant. It also covers shared task chats, member worktrees and chats without a project (`@scratch`). Hidden projects, hidden or archived workspaces and archived chats are excluded from both modes. `GET /v1/chat/status` returns only the status. `GET /v1/chat/events` accepts an optional exclusive `since` cursor and returns sequence numbers and types for thread status and turn start or completion. Advance using the returned cursor even for an empty filtered page. This metadata endpoint is separate from the text stream.

For a paired browser, import `subscribeChat` from `/stream.js` and pass the project ID, thread ID, synchronous state callback and optional connection status callback. Call the returned function to unsubscribe. After pairing, the React reader loads its directory from `GET /v1/chats`. App mode shows activity, projects, tasks and all chats. The overview lists pending requests and running agents before recent chats. It groups chats by workspace and shows live replies, Markdown, code and expandable tool results. The reader disables raw HTML, active links and external images. A read grant includes project and chat names, message text and tool output. Sensitive data may appear in that text. The same TLS trust requirements apply to the reader. Use synthetic data for public tunnel tests.

The client reads `GET /v1/chat/snapshot` over HTTPS with the `X-Tovvu-Remote: 1` header. The snapshot contains the latest 100 entries (user and assistant messages and tool placeholders), thread status, pending approval IDs and kinds, a session marker and the last sequence number for that thread. It excludes tool output and approval commands. The client then opens `/v1/chat/stream` over WSS with the same project and thread and the last applied sequence as `since`. The server subscribes before replay. A bounded queue signals database changes. Batches carry a base cursor and the new sequence. Gaps between global sequence numbers are normal.

The reader uses `GET /v1/chat/history` with `project`, `thread` and the oldest item ID as `before` to prepend up to 100 older entries. It retrieves tool output as plain text with `GET /v1/chat/output` and an `item` ID in the same scope. The server verifies project ownership for both requests. The list names each action: a command, file path, search query or tool, cut to 300 characters, plus changed files with line counts and agent errors. Working directories, tool input and unfiltered tool objects are excluded.

The frontend build produces a separate React entry from `src/remote/Reader.tsx` in `dist/remote`. Only the static mobile assets are exposed. The terminal engine loads on demand. The script is also precompressed for gzip clients. Use literal message keys in the reader sources so the build can select translations from the shared Russian dictionary. Rebuild the desktop binary after changes to embedded reader assets.

The browser applies text deltas using the desktop helper and only advances the in-memory cursor after the state callback returns. Missing history, structural events, an unsequenced change or queue overflow trigger a replacement snapshot. Idle connections exchange a heartbeat every 15 seconds. The client retries with exponential backoff and jitter and reloads state when the page becomes visible again. No message is sent to an agent during recovery.

### Remote commands

After scanning the QR, the desktop user picks an access level before approving the matching code. **View only** covers chats, files and changes. **Work with agents**, selected by default, adds messages, model choice, stopping, attachments, service tasks and answers to permission requests. **Full access** adds approval modes, file editing, Git and terminals. **Customize access** opens the individual grants. Existing devices keep their original grants. Revoke and pair again to change them.

With agent control, a new chat takes a workspace, agent, model, reasoning effort and the first message in one step. In an existing chat the same settings apply to the next message. New chats use ask mode unless the device may choose approval modes. The server only accepts models and efforts from the catalog it loaded for that agent (`GET /v1/models?agent=...`, cached for five minutes) and rejects any other mode without the grant. Messages are sent without an extra confirmation. If a chat is created but its message is not accepted, the text stays in that chat as a draft. Codex and Claude Code also support steering a running turn. Stop targets the turn shown on the phone. Slash commands, persistent permission rules, agent configuration and login remain on the desktop. With permission decisions enabled, requests show the command and affected paths and can be answered from the chat or the Now screen. Questions requiring structured answers stay on the desktop.

The remote handler checks origin, session, project ownership and the matching workspace, agent, mode and turn. The browser sends a fresh command ID with each confirmed action to `POST /v1/commands`. Concurrent or repeated submissions with that ID share a receipt. Reusing the ID for different parameters is rejected. Each session holds up to 1,024 receipts in memory. Restarting or revoking a session discards them. For a pending command the browser stores the outstanding ID in session storage. On an uncertain response it queries `GET /v1/commands?id=...` without resending the command. Verify the chat before dismissing an unknown result. A reply already recorded by the desktop takes precedence.

Run `make smoke SPEC=remote-control` for the isolated Codex, Claude Code and Antigravity fixtures. Add `BROWSER=webkit` for the Russian dark theme. The default uses local HTTPS. Setting `TOVVU_REMOTE_LIVE_TEST=1` explicitly starts a public Quick Tunnel for the temporary fixture.

### Mobile files and Git

Enable **Files, diffs and comments** during pairing to browse Git workspaces in the granted scope and annotate changes. The subordinate **Edit files** and **Stage, commit and push** grants are independent. The access level sets their initial state. Sending a review note requires agent control and a chat in the same workspace. Revoke and pair again to change grants.

The browser sends a workspace ID and relative paths to `POST /v1/workspace`. The desktop resolves the root, checks ownership and uses rooted file operations. The tree includes tracked files and untracked files that Git does not ignore. Git metadata, nested checkout contents, symbolic links and binary previews are unavailable. Text files up to 256 KiB can be edited. Larger UTF-8 files are read in 64 KiB pages. The unified diff loads 160 lines at a time within the existing Git preview limits. New files, deletion, discard, branch switching, conflict resolution, amend and force push have no mobile routes.

The command ledger also covers saves, line comments, whole-file index changes, staged commits and pushes. The service rechecks the workspace version, branch, HEAD and index. Saving also checks the content hash. On conflict, review the new computer version and the phone draft before attempting a new save. Push targets the same branch name on one configured remote with a single push URL. Remote credentials and raw Git errors stay on the desktop.

Use trusted repositories only. Git operations use the desktop Git environment. Patch generation disables external diff and text conversion, but Git filters, commit and pre-push hooks, signing, SSH and credential helpers may run on the computer. These operations are not sandboxed. Local hook failures and remote rejections can prevent completion. Apply the client trust requirements above. Run `make smoke SPEC=remote-workspace` to test with a temporary local bare repository and a simulated agent.

Project checks do not sandbox a local agent. A shell-capable agent can act with the permissions of its local process, including outside the selected project. Keep execution policy changes and credential management local.

### Terminal and extended grants

During pairing the desktop can share one open terminal. In **Entire app** mode, it can also explicitly share all current and future workspace terminals. Keyboard input requires separate approval. This grants access to the shell with its local permissions. Never grant shell access to an untrusted browser. The daemon checks the workspace, terminal ID and creation time. The desktop owns the PTY dimensions. The mobile renderer reflows locally. A reconnect requests the last byte offset and indicates truncated history. Input is never retried. Check the terminal before manually repeating anything after a disconnect. Revoking a device leaves the desktop terminal running.

The agent board can submit a confirmed action to several chats. Actions run one at a time with individual receipts. Incomplete batches do not restart automatically. The attachment grant requires agent control and permits one file up to 1 MiB alongside a text message. Image support depends on the provider. The three service grants are read-only and independent. GitHub and GitLab use the selected project's configured origin and return the first task page. Jira reads up to 20 issues linked to project chats. Service credentials stay on the desktop.

Run `make smoke SPEC=remote-terminal` with an isolated local preview. The local `remote-control` scenario exercises a separate HTTPS client, sample integrations, file upload, multiple agents and device recall. It uses fixture accounts. Keep live tunnel checks separate.

### Home Screen and Web Push assessment

The static client includes a web manifest, icons and a service worker that caches only its own files. Chats are never cached.

Background Web Push is not enabled. [WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) requires a Home Screen installation and a user gesture for notification consent. A future implementation needs a stable client origin, a push-only service worker, separate user consent, per-device subscription revocation, provider endpoint validation and sender key storage. Only send a generic notice. Exclude source code, prompts, project names, credentials and terminal output.

## Local testing

Start with the smallest check that covers the change. Run one command at a time from the repository root.

| Scope | Command |
|---|---|
| Preview a selection without running it | `make check AREA=projectless PLAN=1` |
| Unit tests and a browser scenario for an area | `make check AREA=projectless` |
| One Vitest file | `make test-ui FILE=src/shared/router/hash-router.test.ts` |
| One Go package or selected tests | `make test-go PKG=internal/model TESTS="TestThemeBackgroundFollowsMode TestThemeBackgroundsMatchTokens"` |
| One browser scenario | `make smoke SPEC=projectless-chats BROWSER=webkit` |
| Test selection and cache logic | `make test-runner` |

Choose `projectless`, `sidebar`, `inbox`, `chat`, `settings`, `jira`, `gitlab`, `github`, `editor`, `git` or `terminal`. Combine related areas with `AREA="projectless sidebar"`. The runner removes duplicates. You can also list multiple files in `FILE` or scenario names in `SPEC`. Omit `TESTS` to run a whole package. Unknown selections fail before a broad run can start. Append `PLAN=1` to any test target to inspect the plan.

For browser tests, install the root test dependencies and the browsers you use once.

```bash
npm ci --workspaces=false
npx playwright install chromium webkit
```

The local runner uses a lower process priority, one Vitest worker and one Go package at a time with `GOMAXPROCS` capped at 2. A second local run in the same checkout stops before starting workers. Press Ctrl+C to stop the active run. CI keeps its existing concurrency settings.

Browser scenarios run sequentially with separate temporary state. They share the preview build and reuse the frontend under `apps/desktop/build/test-cache` until the build inputs change. Use `FRESH=1` to rebuild the frontend. The default browser is Chromium. Use `BROWSER=webkit` for scenarios supporting WebKit and `SHOTS=/path/to/output` to keep screenshots from scenarios that support them.

Before committing, run `make test` for the runner tests, style checks, all Vitest files, TypeScript, the Vite build and all Go packages with the race detector on macOS. Run `make smoke-all` separately for all functional browser scenarios. The Windows native test and performance checks have their own commands.

## Windows preview

Native Windows acceptance is still pending. Use an isolated test account and a disposable project for initial testing. Windows builds require the WebView2 Runtime. Install Git for Windows for Git operations and trusted Bash hooks. A local agent can be selected by its full executable path under **Settings → Providers**. Standard npm launchers require Node.js.

From the repository root in PowerShell, with Go and Node.js installed, run the following commands.

```powershell
./scripts/windows.ps1 -Action build
./scripts/windows.ps1 -Action test
```

The build produces `tovvu-desktop.exe` and `tovvu.exe` under `apps/desktop/build/windows-amd64` or `apps/desktop/build/windows-arm64`. Keep both files together. Use `-Action dev` for Vite, `-Action types` to regenerate frontend types or `-Action installer -Version 0.1.0-test` for NSIS and the portable ZIP. The installer action requires `makensis` on PATH. Set `TOVVU_SYSTEM_FRAME=1` before launch to force a standard Windows title bar.

Install test dependencies with `npm ci --workspaces=false` and `npx playwright install chromium`. Run `node tests/windows-platform-smoke.cjs` for the browser checks. Run `node tests/windows-native-smoke.cjs apps/desktop/build/windows-amd64/tovvu-desktop.exe` on a disposable interactive Windows desktop, substituting the ARM64 folder when appropriate. The native test launches a separate WebView2 profile and uses a local test agent.

## Performance checks

Run `make test-perf` on macOS with Git, SQLite, WebKit and Chromium installed when measuring performance. The test creates a temporary profile, 30 projects, a checkout with 50,000 tracked and 10,000 untracked files, and a chat with 20,000 messages. It prints one JSON record per measurement. Times are in milliseconds. Heap and resident memory are in MiB.

The navigation check measures tab selection and content readiness separately for chats, projects, files and diffs. It checks for duplicate reads, unwanted history pages, stale project selection and lost external edits. Run it alone with `make smoke SPEC=navigation-performance PERF_STRICT=1`. Both checks use isolated previews.

For a longer check, run the following command.

```bash
make smoke SPEC=performance PERF_RUNS=30 PERF_CYCLES=100 PERF_SOAK_SECONDS=3600 PERF_STRICT=1
```

The startup measurements use fresh browser contexts and an already running preview server. The first screen is ready when the welcome content appears or the chat field receives focus and accepts typing. The memory check uses Chromium garbage collection and samples the Go preview process separately. During a soak, the test simulates stream disconnects and checks which chats reload. Strict timing checks are intended for a dedicated benchmark machine.

## Project layout

```text
apps/desktop/
  main.go                 Window, native menus, dialogs and notifications
  cmd/tovvu/             The tovvu CLI that agents use for orchestration
  cmd/preview/            The same API over HTTP, for the browser and smoke tests
  cmd/fakeagent/          A scripted agent for tests
  internal/api/           HTTP API, events, Git operations, chat harness and workspaces
  internal/provider/      Codex, Claude Code and Antigravity adapters
  internal/orchestration/ Coordinator, tasks, workers and mailbox
  internal/store/         SQLite storage and the event bus
  frontend/src/           React 19, TypeScript and Tailwind v5
tests/                    Browser smoke tests
```

App data lives in `~/Library/Application Support/Tovvu/`.

## Release artwork

| Artwork | Command |
|---|---|
| DMG background and Windows setup window | `node scripts/gen-installer-assets.mjs` |
| README banner and social preview | `node scripts/gen-github-assets.mjs` |
| Notification sounds (needs `ffmpeg`) | `node scripts/gen-notification-sounds.mjs` |

Run `npm install` in the repository root first.
