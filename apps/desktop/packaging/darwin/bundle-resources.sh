#!/bin/sh
set -eu

packaging=$(cd "$(dirname "$0")/.." && pwd)
contents=$1
resources="$contents/Resources"
mkdir -p "$resources"
cp "$packaging/Info.plist" "$contents/Info.plist"
cp "$packaging/icon.icns" "$resources/icon.icns"

if ! xcrun --find actool >/dev/null 2>&1 || [ "$(xcrun --sdk macosx --show-sdk-version | cut -d. -f1)" -lt 26 ]; then
    if [ "${2:-}" = --require-catalog ]; then
        echo "Xcode 26 or newer is required to compile the macOS release icon." >&2
        exit 1
    fi
    echo "Using icon.icns only. Select Xcode 26 or newer to include the layered macOS icon."
    exit 0
fi

output=$(mktemp -d)
trap 'rm -rf "$output"' EXIT
xcrun actool "$packaging/darwin/icon.icon" --compile "$output" \
    --app-icon icon --platform macosx --target-device mac --minimum-deployment-target 15.0 \
    --output-partial-info-plist "$output/Info.plist" --output-format human-readable-text --warnings --errors
test -s "$output/Assets.car"
cp "$output/Assets.car" "$resources/Assets.car"
plutil -insert CFBundleIconName -string icon "$contents/Info.plist"
