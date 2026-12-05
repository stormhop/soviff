#!/bin/sh
set -eu

if [ -n "${ORCA_MANAGED_AGENT_PATH:-}" ]; then
    PATH=$(awk -v path="$PATH" -v drop="$ORCA_MANAGED_AGENT_PATH" 'BEGIN {
        n = split(drop, d, ":"); for (i = 1; i <= n; i++) skip[d[i]] = 1
        m = split(path, p, ":"); out = ""
        for (i = 1; i <= m; i++) if (p[i] != "" && !(p[i] in skip)) out = out (out == "" ? "" : ":") p[i]
        print out
    }')
    export PATH
fi
for review_orca_var in $(env | sed -n 's/^\(ORCA_[A-Za-z0-9_]*\)=.*/\1/p'); do
    unset "$review_orca_var"
done
if [ "${TERM_PROGRAM:-}" = Orca ]; then
    unset TERM_PROGRAM TERM_PROGRAM_VERSION
fi
if [ "${__CFBundleIdentifier:-}" = com.stablyai.orca ]; then
    unset __CFBundleIdentifier
fi

cd "$(dirname "$0")/../apps/desktop"

if [ ! -d frontend/node_modules ]; then
    npm --prefix frontend ci --no-audit --no-fund
fi
npm --prefix frontend run build

review_port=${PORT:-5176}
review_bin_dir="build/bin"
review_bundle="$review_bin_dir/Hunklo Dev.app"
review_pending_bundle="$review_bin_dir/Hunklo Dev.pending.app"
review_candidate_bundle="$review_bin_dir/Hunklo Dev.candidate.app"
review_vite_pid=
review_app_pid=
review_pending=false

rm -rf build/Hunklo\ Dev-*.app "build/Hunklo Dev Package.app" build/hunklo-dev \
       "$review_pending_bundle" "$review_candidate_bundle"

review_process_running() {
    review_process_state=$(ps -p "$1" -o stat= 2>/dev/null | tr -d ' ')
    case "$review_process_state" in
        ''|Z*) return 1 ;;
        *) return 0 ;;
    esac
}

review_cleanup() {
    trap - EXIT INT TERM
    if [ -n "$review_app_pid" ] && review_process_running "$review_app_pid"; then
        kill "$review_app_pid" 2>/dev/null || true
        wait "$review_app_pid" 2>/dev/null || true
    fi
    if [ -n "$review_vite_pid" ]; then
        pkill -TERM -P "$review_vite_pid" 2>/dev/null || true
        kill "$review_vite_pid" 2>/dev/null || true
        wait "$review_vite_pid" 2>/dev/null || true
    fi
    rm -rf "$review_pending_bundle" "$review_candidate_bundle"
}
trap review_cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

review_port_belongs_to_vite() {
    review_listener_pid=$(lsof -tiTCP:"$review_port" -sTCP:LISTEN 2>/dev/null | head -n 1 || true)
    while [ -n "$review_listener_pid" ] && [ "$review_listener_pid" -gt 1 ]; do
        if [ "$review_listener_pid" = "$review_vite_pid" ]; then
            return 0
        fi
        review_listener_pid=$(ps -p "$review_listener_pid" -o ppid= 2>/dev/null | tr -d ' ')
    done
    return 1
}

review_source_hash() {
    find . \( -path './.git' -o -path './build' -o -path './frontend/node_modules' \) -prune -o -type f \( -name '*.go' -o -name go.mod -o -name go.sum \) -exec shasum {} + | shasum | awk '{print $1}'
}

review_build_bundle() {
    review_target_bundle=$1
    rm -rf "$review_target_bundle"
    mkdir -p "$review_target_bundle/Contents/MacOS" "$review_target_bundle/Contents/Resources" || return $?
    cp packaging/Info.plist "$review_target_bundle/Contents/Info.plist" || return $?
    cp packaging/icon.icns "$review_target_bundle/Contents/Resources/icon.icns" || return $?
    /usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier dev.hunklo.app.dev' "$review_target_bundle/Contents/Info.plist" || return $?
    CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -ldflags="-extldflags=-mmacosx-version-min=15.0" -o "$review_target_bundle/Contents/MacOS/hunklo-desktop" . || return $?
    CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=15.0 go build -ldflags="-extldflags=-mmacosx-version-min=15.0" -o "$review_target_bundle/Contents/MacOS/hunklo" ./cmd/hunklo || return $?
    codesign --force --deep --sign - "$review_target_bundle"
}

review_launch_app() {
    if [ -n "$review_vite_pid" ]; then
        FRONTEND_DEVSERVER_URL="http://127.0.0.1:$review_port" "$review_bundle/Contents/MacOS/hunklo-desktop" "$@" &
    else
        "$review_bundle/Contents/MacOS/hunklo-desktop" "$@" &
    fi
    review_app_pid=$!
}

mkdir -p "$review_bin_dir"
node frontend/node_modules/vite/bin/vite.js frontend --host 127.0.0.1 --port "$review_port" --strictPort &
review_vite_pid=$!
review_ready=false
for review_attempt in $(seq 1 100); do
    if ! review_process_running "$review_vite_pid"; then
        wait "$review_vite_pid"
        exit 1
    fi
    if review_port_belongs_to_vite && curl --silent --fail "http://127.0.0.1:$review_port/" >/dev/null; then
        review_ready=true
        break
    fi
    sleep 0.1
done
if [ "$review_ready" != true ]; then
    printf '%s\n' "Vite did not acquire 127.0.0.1:$review_port." >&2
    exit 1
fi

review_last_hash=$(review_source_hash)
if ! review_build_bundle "$review_bundle"; then
    exit 1
fi
printf '%s\n' "Dev app bundle: $review_bundle"
review_launch_app "$@"

while :; do
    if [ -n "$review_vite_pid" ] && ! review_process_running "$review_vite_pid"; then
        printf '%s\n' 'Vite stopped.' >&2
        wait "$review_vite_pid" 2>/dev/null || true
        review_vite_pid=
    fi
    sleep 1
    review_source_hash_now=$(review_source_hash)
    if [ "$review_source_hash_now" != "$review_last_hash" ]; then
        review_last_hash=$review_source_hash_now
        review_pending=false
        printf '%s\n' 'Go sources changed. Rebuilding dev bundle…'
        if npm --prefix frontend run build; then
            if review_build_bundle "$review_candidate_bundle"; then
                rm -rf "$review_pending_bundle"
                mv "$review_candidate_bundle" "$review_pending_bundle"
                review_pending=true
                printf '%s\n' 'Updated dev bundle ready — quit the app (Cmd+Q) to relaunch with it.'
            else
                rm -rf "$review_candidate_bundle"
                printf '%s\n' 'Go build failed. Keeping current app.' >&2
            fi
        else
            printf '%s\n' 'Frontend build failed. Keeping current app.' >&2
        fi
        continue
    fi

    if ! review_process_running "$review_app_pid"; then
        review_app_exit=0
        wait "$review_app_pid" || review_app_exit=$?
        if [ "$review_pending" = true ]; then
            rm -rf "$review_bundle"
            mv "$review_pending_bundle" "$review_bundle"
            review_pending=false
            review_launch_app "$@"
            printf '%s\n' 'Hunklo reopened with latest build.'
            continue
        fi
        exit "$review_app_exit"
    fi
done
