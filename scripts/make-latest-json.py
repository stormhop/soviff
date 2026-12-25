#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_ASSETS = {
    "darwin-universal": "soviff-darwin-universal",
    "darwin-universal-app": "soviff-darwin-universal.app.zip",
    "windows-amd64-bundle": "soviff-{version}-windows-amd64-portable.zip",
    "windows-arm64-bundle": "soviff-{version}-windows-arm64-portable.zip",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate latest.json for the Soviff auto-updater.")
    parser.add_argument("--release-dir", required=True, type=Path)
    parser.add_argument("--tag", required=True, help="release tag, e.g. v0.1.0")
    parser.add_argument("--repo", required=True, help="owner/repo that hosts the releases")
    parser.add_argument("--notes-file", type=Path, default=None)
    parser.add_argument("--localized-notes-dir", type=Path, default=None, help="folder with <version>.<language>.md files")
    parser.add_argument(
        "--platforms",
        default=None,
        help="comma-separated platform keys. Defaults to all platforms; every asset is required.",
    )
    parser.add_argument(
        "--require-signature",
        action="store_true",
        help="fail if any included platform is missing its <asset>.minisig file",
    )
    args = parser.parse_args()

    release_dir: Path = args.release_dir
    if not release_dir.is_dir():
        print(f"error: release dir not found: {release_dir}", file=sys.stderr)
        return 1

    tag = args.tag if args.tag.startswith("v") else f"v{args.tag}"
    version = tag[1:]

    notes = "Bug fixes and improvements"
    if args.notes_file and args.notes_file.is_file():
        loaded = args.notes_file.read_text(encoding="utf-8").strip()
        if loaded:
            notes = loaded

    localized = {}
    if args.localized_notes_dir:
        for path in sorted(args.localized_notes_dir.glob(f"{version}.*.md")):
            language = path.name[len(version) + 1 : -3]
            if language != "en":
                localized[language] = path.read_text(encoding="utf-8").strip()
        if not all(localized.values()) or not localized:
            print(f"error: no localized notes for {version} in {args.localized_notes_dir}", file=sys.stderr)
            return 1

    if args.platforms:
        requested = [p.strip() for p in args.platforms.split(",") if p.strip()]
        for platform in requested:
            if platform not in DEFAULT_ASSETS:
                print(f"error: unknown platform key: {platform}", file=sys.stderr)
                return 1
        assets = {p: DEFAULT_ASSETS[p] for p in requested}
    else:
        assets = DEFAULT_ASSETS
    assets = {p: name.format(version=version) for p, name in assets.items()}

    manifest: dict = {
        "version": version,
        "notes": notes,
        **({"localized_notes": localized} if localized else {}),
        "published_at": datetime.now(timezone.utc)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z"),
        "platforms": {},
    }

    for platform, asset in assets.items():
        asset_path = release_dir / asset
        if not asset_path.exists():
            print(f"error: missing asset for platform {platform}: {asset_path}", file=sys.stderr)
            return 1
        entry = {
            "url": f"https://github.com/{args.repo}/releases/download/{tag}/{asset}",
            "sha256": sha256_file(asset_path),
        }
        sig_path = release_dir / f"{asset}.minisig"
        if sig_path.exists():
            entry["signature"] = f"https://github.com/{args.repo}/releases/download/{tag}/{asset}.minisig"
        elif args.require_signature:
            print(f"error: missing signature for platform {platform}: {sig_path}", file=sys.stderr)
            return 1
        manifest["platforms"][platform] = entry

    if not manifest["platforms"]:
        print("error: no platforms produced", file=sys.stderr)
        return 1

    out_path = release_dir / "latest.json"
    out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out_path} with platforms: {', '.join(manifest['platforms'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
