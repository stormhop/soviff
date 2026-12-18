#!/bin/sh
set -eu

cd "$(dirname "$0")/../apps/desktop"

if [ ! -d frontend/node_modules ]; then
    npm --prefix frontend ci --no-audit --no-fund
fi
npm --prefix frontend run build

review_bundle="build/Soviff Dev Package.app"
review_candidate="$review_bundle.staging"
trap 'rm -rf "$review_candidate"' EXIT
rm -rf "$review_candidate"
mkdir -p "$review_candidate/Contents/MacOS" "$review_candidate/Contents/Resources"
cp packaging/Info.plist "$review_candidate/Contents/Info.plist"
cp packaging/icon.icns "$review_candidate/Contents/Resources/icon.icns"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier dev.soviff.app.dev' "$review_candidate/Contents/Info.plist"
CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -ldflags="-extldflags=-mmacosx-version-min=15.0" -o "$review_candidate/Contents/MacOS/soviff-desktop" .
CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -ldflags="-extldflags=-mmacosx-version-min=15.0" -o "$review_candidate/Contents/MacOS/soviff" ./cmd/soviff
codesign --force --deep --sign - "$review_candidate"
if [ -e "$review_bundle" ] && lsof -t "$review_bundle/Contents/MacOS/soviff-desktop" >/dev/null 2>&1; then
    printf '%s\n' 'The packaged dev app is open. Close it before rebuilding this bundle.' >&2
    exit 1
fi
rm -rf "$review_bundle"
mv "$review_candidate" "$review_bundle"
touch "$review_bundle"
printf '%s\n' "$review_bundle"
