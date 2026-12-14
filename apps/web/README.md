# Soviff web (landing + docs)

Astro Starlight project powering the public Soviff site (`soviff.dev`):

- `/` — standalone marketing landing (`src/pages/index.astro`, styles in `src/styles/site.css`).
- `/download/` — prerequisites and build-from-source instructions for macOS 15+.
- `/docs/...` — documentation: getting started, orchestration, providers, workspaces, Git review, and reference.
- `/changelog/` — notable changes.
- `/privacy/` — local storage, Keychain tokens, and privacy details.
- `/404` — missing-page fallback.

## Local development

From the repo root:

```sh
make web-install
make web-dev
```

Or using npm scripts:

```sh
npm install
npm run web:dev
```

Opens on `http://localhost:4321`. Use `WEB_PORT=4322 make web-dev` to run on another port.

## Build & preview

```sh
make web-build
make web-preview
```

## Regenerating visual assets

```sh
make web-assets
make web-scenes
```

- `scripts/gen-web-assets.mjs` renders `logo.png`, `favicon-32.png`, `apple-touch-icon.png`, and `og.png` from `apps/desktop/packaging/icon.svg`.
- `scripts/gen-scenes.mjs` renders the painterly dusk and night scenes into `apps/web/src/assets/scenes/`.

## Domain configuration

`site.config.mjs` reads `PRIMARY_DOMAIN` from `site.constants.mjs` (`soviff.dev`) and supports `SOVIFF_SITE_URL` and `SOVIFF_SITE_BASE` overrides at build time.
