.PHONY: dev types frontend package-dev build build-frontend test test-race run preview clean

DESKTOP_DIR := apps/desktop
APP_BUNDLE := $(DESKTOP_DIR)/build/bin/Hunklo.app

dev:
	sh scripts/dev.sh

types:
	cd $(DESKTOP_DIR) && go tool tygo generate && awk '!/^\/\// { gsub(/ \/\*[^*]*\*\//, ""); print }' frontend/src/entities/session/model/generated.ts > frontend/src/entities/session/model/generated.ts.tmp && mv frontend/src/entities/session/model/generated.ts.tmp frontend/src/entities/session/model/generated.ts

frontend: types
	cd $(DESKTOP_DIR)/frontend && npm run dev

package-dev:
	sh scripts/package-dev.sh

build-frontend: types
	cd $(DESKTOP_DIR)/frontend && npm ci --no-audit --no-fund && npm run build

build: build-frontend
	mkdir -p "$(APP_BUNDLE)/Contents/MacOS" "$(APP_BUNDLE)/Contents/Resources"
	cp $(DESKTOP_DIR)/packaging/Info.plist "$(APP_BUNDLE)/Contents/Info.plist"
	cp $(DESKTOP_DIR)/packaging/icon.icns "$(APP_BUNDLE)/Contents/Resources/icon.icns"
	cd $(DESKTOP_DIR) && CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -tags production -trimpath -ldflags="-s -w -extldflags=-mmacosx-version-min=15.0" -o "build/bin/Hunklo.app/Contents/MacOS/hunklo" .
	codesign --force --deep --sign - "$(APP_BUNDLE)"

test:
	cd $(DESKTOP_DIR) && go test -race ./...
	cd $(DESKTOP_DIR)/frontend && npm run check:styles && npm run test && npm run build

test-race:
	cd $(DESKTOP_DIR) && go test -race ./...

run:
	open "$(APP_BUNDLE)"

preview:
	cd $(DESKTOP_DIR) && go run ./cmd/preview

clean:
	rm -rf $(DESKTOP_DIR)/build \
	       $(DESKTOP_DIR)/frontend/dist/assets \
	       $(DESKTOP_DIR)/frontend/dist/index.html
