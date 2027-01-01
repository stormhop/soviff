#!/bin/sh
set -eu

output=${1:?usage: build-connectors.sh <output-directory>}
mkdir -p "$output"
output=$(cd "$output" && pwd)
cd "$(dirname "$0")/.."
version=$(sed -n 's/^[[:space:]]*connectorVersion *= "\(.*\)"$/\1/p' apps/desktop/internal/remote/install.go)
test -n "$version"
cd apps/connector
GOWORK=off go mod download github.com/cloudflare/cloudflared
license=$(GOWORK=off go list -m -f '{{.Dir}}' github.com/cloudflare/cloudflared)/LICENSE
test -s "$license"
cp "$license" "$output/soviff-connector-$version-LICENSE.txt"
for target in darwin/arm64 darwin/amd64 windows/arm64 windows/amd64; do
    system=${target%/*}
    arch=${target#*/}
    name="soviff-connector-$version-$system-$arch"
    GOWORK=off CGO_ENABLED=0 GOOS="$system" GOARCH="$arch" go build -trimpath -ldflags="-s -w -X main.version=$version" -o "$output/$name" .
    gzip -9 -n "$output/$name"
done
