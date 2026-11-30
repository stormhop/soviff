.PHONY: dev frontend package-dev build build-frontend test test-race run preview clean

APP_BUNDLE := build/bin/Hunklo.app

dev:
	sh scripts/dev.sh

frontend:
	cd frontend && npm run dev

package-dev:
	sh scripts/package-dev.sh

build-frontend:
	cd frontend && npm ci --no-audit --no-fund && npm run build

build: build-frontend
	mkdir -p "$(APP_BUNDLE)/Contents/MacOS" "$(APP_BUNDLE)/Contents/Resources"
	cp build/Info.plist "$(APP_BUNDLE)/Contents/Info.plist"
	cp build/icon.icns "$(APP_BUNDLE)/Contents/Resources/icon.icns"
	CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -tags production -trimpath -ldflags="-s -w -extldflags=-mmacosx-version-min=15.0" -o "$(APP_BUNDLE)/Contents/MacOS/hunklo" .
	codesign --force --deep --sign - "$(APP_BUNDLE)"

test:
	go test -race ./...
	cd frontend && npm run build

test-race:
	go test -race ./...

run:
	open "$(APP_BUNDLE)"

preview:
	go run ./cmd/preview

clean:
	rm -rf build/bin \
	       build/Hunklo\ Dev-*.app \
	       "build/Hunklo Dev Package.app" \
	       build/hunklo-dev \
	       frontend/dist/assets \
	       frontend/dist/index.html
