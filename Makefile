.PHONY: help dev types frontend package-dev build build-frontend connector remote-site check test test-ui test-go test-runner test-race test-perf run preview clean macos-icon windows-icon remote-icons brand-assets smoke smoke-all smoke-vite-dev \
        install web-install web-dev web-build web-preview web-check web-scenes web-assets web-screenshots web-check-docs web-clean

DESKTOP_DIR := apps/desktop
WEB_DIR := apps/web
APP_BUNDLE := $(DESKTOP_DIR)/build/bin/Soviff.app
WEB_PORT ?= 4321

help:
	@printf '%s\n' 'Desktop targets:'
	@printf '  %-24s %s\n' 'make dev' 'Run Soviff Dev.app with Vite hot reload and Go rebuilds'
	@printf '  %-24s %s\n' 'make frontend' 'Generate TS types and run desktop Vite dev server'
	@printf '  %-24s %s\n' 'make types' 'Generate TypeScript types from Go models via tygo'
	@printf '  %-24s %s\n' 'make build' 'Build production Soviff.app signed ad hoc'
	@printf '  %-24s %s\n' 'make connector' 'Build the Remote tunnel connector for local builds'
	@printf '  %-24s %s\n' 'make remote-site OUT=...' 'Build the phone client into a soviff-remote checkout'
	@printf '  %-24s %s\n' 'make run' 'Open built Soviff.app'
	@printf '  %-24s %s\n' 'make preview' 'Run API without Wails on http://127.0.0.1:7421'
	@printf '  %-24s %s\n' 'make check AREA=...' 'Run focused checks, e.g. AREA=projectless. Add PLAN=1 to list steps'
	@printf '  %-24s %s\n' 'make test-ui FILE=...' 'Run selected Vitest files under frontend/src'
	@printf '  %-24s %s\n' 'make test-go PKG=...' 'Run a Go package, optionally with TESTS="TestFoo TestBar"'
	@printf '  %-24s %s\n' 'make test-runner' 'Check selection, resource limits, locking and asset caching'
	@printf '  %-24s %s\n' 'make smoke SPEC=...' 'Run selected browser scenarios, one at a time'
	@printf '  %-24s %s\n' 'make smoke-vite-dev' 'Check the Vite development server in Chromium'
	@printf '  %-24s %s\n' 'make smoke-all' 'Run the browser suite serially, excluding benchmarks and Windows native'
	@printf '  %-24s %s\n' 'make test' 'Run the full core checks serially before committing'
	@printf '  %-24s %s\n' 'make test-perf' 'Run startup, navigation, checkout, stream and memory checks'
	@printf '  %-24s %s\n' 'make test-race' 'Run Go tests with the race detector'
	@printf '  %-24s %s\n' 'make macos-icon' 'Regenerate the macOS icon layer and icon.icns from icon.svg'
	@printf '  %-24s %s\n' 'make windows-icon' 'Regenerate icon.ico and Windows resources from the SVG icon sources'
	@printf '  %-24s %s\n' 'make clean' 'Remove desktop build artifacts'
	@printf '%s\n' ''
	@printf '%s\n' 'Web (soviff.dev landing & docs) targets:'
	@printf '  %-24s %s\n' 'make web-install' 'Install npm dependencies for apps/web'
	@printf '  %-24s %s\n' 'make web-dev' 'Start Astro dev server on http://localhost:$(WEB_PORT)'
	@printf '  %-24s %s\n' 'make web-build' 'Type-check and build static site into apps/web/dist/'
	@printf '  %-24s %s\n' 'make web-preview' 'Preview the built production site locally'
	@printf '  %-24s %s\n' 'make web-check' 'Run astro check on apps/web'
	@printf '  %-24s %s\n' 'make web-scenes' 'Regenerate painterly hero/CTA WebP scenes'
	@printf '  %-24s %s\n' 'make remote-icons' 'Regenerate the phone client icons from icon.svg'
	@printf '  %-24s %s\n' 'make brand-assets' 'Regenerate Soviff and menu bar icons'
	@printf '  %-24s %s\n' 'make web-assets' 'Regenerate favicon, logo and OG image from site-logo.svg'
	@printf '  %-24s %s\n' 'make web-screenshots' 'Capture documentation screenshots from the demo'
	@printf '  %-24s %s\n' 'make web-check-docs' 'Check links and screenshots in the built docs'
	@printf '  %-24s %s\n' 'make web-clean' 'Remove apps/web/dist and apps/web/.astro'
	@printf '  %-24s %s\n' 'make install' 'Install dependencies for desktop frontend and apps/web'

install: web-install
	cd $(DESKTOP_DIR)/frontend && npm ci --no-audit --no-fund

dev:
	sh scripts/dev.sh

types:
	cd $(DESKTOP_DIR) && go tool tygo generate && go tool tygo generate --config tygo-workspace.yaml && for file in frontend/src/entities/session/model/generated.ts frontend/src/entities/workspace/model/generated-workspace.ts; do awk '!/^\/\// { gsub(/ \/\*[^*]*\*\//, ""); print }' "$$file" > "$$file.tmp" && mv "$$file.tmp" "$$file" || exit 1; done

frontend: types
	cd $(DESKTOP_DIR)/frontend && npm run dev

package-dev:
	sh scripts/package-dev.sh

build-frontend: types
	cd $(DESKTOP_DIR)/frontend && npm ci --no-audit --no-fund && npm run build

build: build-frontend
	rm -rf "$(APP_BUNDLE).staging"
	mkdir -p "$(APP_BUNDLE).staging/Contents/MacOS"
	sh $(DESKTOP_DIR)/packaging/darwin/bundle-resources.sh "$(APP_BUNDLE).staging/Contents"
	cp LICENSE "$(APP_BUNDLE).staging/Contents/Resources/LICENSE"
	node scripts/gen-third-party-notices.mjs "$(APP_BUNDLE).staging/Contents/Resources/THIRD_PARTY_NOTICES.txt"
	cd $(DESKTOP_DIR) && CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -tags production -trimpath -ldflags="-s -w -extldflags=-mmacosx-version-min=15.0" -o "build/bin/Soviff.app.staging/Contents/MacOS/soviff-desktop" .
	cd $(DESKTOP_DIR) && CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -tags production -trimpath -ldflags="-s -w -extldflags=-mmacosx-version-min=15.0" -o "build/bin/Soviff.app.staging/Contents/MacOS/soviff" ./cmd/soviff
	codesign --force --deep --sign - "$(APP_BUNDLE).staging"
	rm -rf "$(APP_BUNDLE)"
	mv "$(APP_BUNDLE).staging" "$(APP_BUNDLE)"
	touch "$(APP_BUNDLE)"

remote-site:
	node scripts/build-remote-site.mjs "$(OUT)"

connector:
	mkdir -p $(DESKTOP_DIR)/build/connector
	cd apps/connector && GOWORK=off CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../desktop/build/connector/soviff-connector .

check test test-ui test-go test-runner test-perf test-race smoke smoke-all smoke-vite-dev:
	@exec "$$(node -p process.execPath)" scripts/test.mjs $@

run:
	open "$(APP_BUNDLE)"

preview:
	cd $(DESKTOP_DIR) && go run ./cmd/preview

clean:
	rm -rf $(DESKTOP_DIR)/build \
	       $(DESKTOP_DIR)/frontend/dist/assets \
	       $(DESKTOP_DIR)/frontend/dist/index.html

macos-icon:
	node scripts/gen-macos-icon.mjs

windows-icon:
	node scripts/gen-windows-icon.mjs

remote-icons:
	node scripts/gen-remote-icons.mjs

brand-assets:
	node scripts/gen-brand-assets.mjs

web-install:
	npm install --no-audit --no-fund

web-dev:
	npm --workspace @soviff/web run dev -- --port $(WEB_PORT)

web-build:
	npm run web:build

web-preview:
	npm --workspace @soviff/web run preview -- --port $(WEB_PORT)

web-check:
	npm run web:check

web-scenes:
	npm run web:scenes

web-assets:
	npm run web:assets

web-screenshots:
	cd $(DESKTOP_DIR)/frontend && npm run build
	npm run web:screenshots

web-check-docs: web-build
	npm run web:check-docs

web-clean:
	rm -rf $(WEB_DIR)/dist $(WEB_DIR)/.astro
