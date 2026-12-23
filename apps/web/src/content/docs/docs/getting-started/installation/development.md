---
title: "Development mode and tests"
description: "Run Soviff with hot reload, open it in a browser with demo projects and run the checks."
---

## Hot reload

```bash
cd apps/desktop/frontend && npm ci && cd ../../..
make dev
```

`make dev` opens a separate `Soviff Dev.app`. Interface changes appear right away. Go code is rebuilt in the background and applied when you quit the dev app with `⌘Q`. Set `PORT=5177` before the command to use another frontend port.

## Preview in a browser

The preview serves the same interface without the desktop window. The demo adds sample projects and chats, and never touches your own data:

```bash
cd apps/desktop && go run ./cmd/preview -fixture demo
```

Open `http://127.0.0.1:7421`.

## Run the checks

```bash
make test
```

This runs the Go tests with the race detector, style checks, frontend tests, type checks and a production build of the interface.

The [development guide](https://github.com/stormhop/soviff/blob/main/docs/development.md) covers Windows builds, performance checks and the project layout. Read [CONTRIBUTING.md](https://github.com/stormhop/soviff/blob/main/CONTRIBUTING.md) before you send a pull request.
