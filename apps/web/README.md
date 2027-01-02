# Tovvu web (landing + docs)

Astro Starlight project powering the public Tovvu site (`stormhop.github.io/tovvu`):

- `/` — standalone marketing landing (`src/pages/index.astro`, styles in `src/styles/site.css`).
- `/download/` — prerequisites and build-from-source instructions for macOS 15+.
- `/docs/...` — documentation: getting started, agents, teams, workspaces and Git, reference and help. Every page is also served as Markdown (`/docs/faq.md`), and `/llms.txt` and `/llms-full.txt` list them for agents.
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

## Editing the documentation

- Pages live in `src/content/docs/docs/`. Add a new page to `docs.sidebar.mjs`, or to `docs.topics.mjs` if it belongs to a guide.
- `make web-check-docs` builds the site and fails on broken links, missing headings, pages outside the sidebar and unused screenshots.
- `make web-screenshots` captures `src/assets/screenshots/` from the demo project. It needs `sqlite3` and Playwright with Chromium (`npm install` and `npx playwright install chromium`). To update only some images, pass their names: `node scripts/gen-docs-screenshots.mjs chat diff`.

## Regenerating visual assets

```sh
make web-assets
make web-scenes
```

- `scripts/gen-web-assets.mjs` renders `logo.png`, `favicon-32.png`, `apple-touch-icon.png`, and `og.png` from `apps/web/src/assets/site-logo.svg`.
- `scripts/gen-scenes.mjs` renders the painterly dusk and night scenes into `apps/web/src/assets/scenes/`.

## Domain configuration

`site.config.mjs` reads the default Pages origin and path from `site.constants.mjs` (`https://stormhop.github.io/tovvu/`) and supports `TOVVU_SITE_URL` and `TOVVU_SITE_BASE` overrides at build time.

## Deployment

`.github/workflows/pages.yml` builds the site for `https://stormhop.github.io/tovvu/`, checks its links and publishes it to GitHub Pages on every push to `main` that changes the site. `web-deploy.yml` publishes to `tovvu.dev` and stays off until the `TOVVU_SITE_DEPLOY_ENABLED` variable is `true`.
