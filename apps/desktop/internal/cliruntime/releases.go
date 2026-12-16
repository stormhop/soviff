package cliruntime

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"golang.org/x/mod/semver"
)

const codexReleases = "https://releases.openai.com/codex"
const claudeReleases = "https://downloads.claude.ai/claude-code-releases"
const agyReleases = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app"

type release struct {
	version  string
	url      string
	fallback string
	digest   string
	size     int64
	archive  bool
	sha512   bool
}

func Supported(kind string) bool {
	if kind != "codex" && kind != "claude" && kind != "agy" {
		return false
	}
	if runtime.GOARCH != "arm64" && runtime.GOARCH != "amd64" {
		return false
	}
	if runtime.GOOS == "windows" {
		return true
	}
	return runtime.GOOS == "darwin"
}

func validVersion(version string) bool {
	v := "v" + version
	return semver.IsValid(v) && strings.TrimPrefix(semver.Canonical(v), "v") == version
}

func validDigest(digest string) bool {
	_, err := hex.DecodeString(digest)
	return len(digest) == 64 && err == nil
}

func request(ctx context.Context, address string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept-Encoding", "identity")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		res.Body.Close()
		return nil, fmt.Errorf("HTTP %d from %s", res.StatusCode, req.URL.Host)
	}
	return res, nil
}

func metadata(ctx context.Context, address string) ([]byte, error) {
	res, err := request(ctx, address)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	const limit = 2 << 20
	data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if len(data) > limit {
		return nil, errors.New("Release metadata is too large")
	}
	return data, err
}

func latestRelease(ctx context.Context, kind string) (release, error) {
	switch kind {
	case "codex":
		r, err := codexRelease(ctx, codexReleases+"/channels/latest", false)
		if err == nil || ctx.Err() != nil {
			return r, err
		}
		r, fallbackErr := codexRelease(ctx, "https://api.github.com/repos/openai/codex/releases/latest", true)
		if fallbackErr != nil {
			return release{}, fmt.Errorf("Codex release lookup failed: %w", errors.Join(err, fallbackErr))
		}
		return r, nil
	case "claude":
		return claudeRelease(ctx)
	case "agy":
		return agyRelease(ctx)
	default:
		return release{}, errors.New("Unknown agent runtime")
	}
}

func codexRelease(ctx context.Context, address string, github bool) (release, error) {
	data, err := metadata(ctx, address)
	if err != nil {
		return release{}, err
	}
	var info struct {
		Tag    string `json:"tag_name"`
		Assets []struct {
			Name   string `json:"name"`
			Size   int64  `json:"size"`
			Digest string `json:"digest"`
		} `json:"assets"`
	}
	if err := json.Unmarshal(data, &info); err != nil {
		return release{}, err
	}
	version, ok := strings.CutPrefix(info.Tag, "rust-v")
	if !ok || !validVersion(version) || semver.Prerelease("v"+version) != "" {
		return release{}, errors.New("Unexpected Codex release tag")
	}
	asset, err := codexPackageAsset(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		return release{}, err
	}
	mirror := codexReleases + "/releases/" + version + "/"
	origin := "https://github.com/openai/codex/releases/download/" + info.Tag + "/"
	base, fallback := mirror, origin
	if github {
		base, fallback = origin, mirror
	}
	for _, a := range info.Assets {
		if a.Name != asset {
			continue
		}
		digest := strings.ToLower(strings.TrimPrefix(a.Digest, "sha256:"))
		if validDigest(digest) {
			return release{version: version, url: base + asset, fallback: fallback + asset, digest: digest, size: a.Size, archive: true}, nil
		}
		break
	}
	return release{}, fmt.Errorf("Codex release has no verified package for %s/%s", runtime.GOOS, runtime.GOARCH)
}

func codexPackageAsset(goos, arch string) (string, error) {
	targetArch := ""
	switch arch {
	case "amd64":
		targetArch = "x86_64"
	case "arm64":
		targetArch = "aarch64"
	default:
		return "", errors.New("Unsupported Codex architecture")
	}
	targetOS := ""
	switch goos {
	case "darwin":
		targetOS = "apple-darwin"
	case "windows":
		targetOS = "pc-windows-msvc"
	default:
		return "", errors.New("Unsupported Codex operating system")
	}
	return "codex-package-" + targetArch + "-" + targetOS + ".tar.gz", nil
}

func claudePlatform(goos, arch string) (string, string, error) {
	if goos == "darwin" {
		switch arch {
		case "arm64":
			return "darwin-arm64", "claude", nil
		case "amd64":
			return "darwin-x64", "claude", nil
		}
	}
	if goos == "windows" {
		switch arch {
		case "arm64":
			return "win32-arm64", "claude.exe", nil
		case "amd64":
			return "win32-x64", "claude.exe", nil
		}
	}
	return "", "", errors.New("Unsupported Claude Code platform")
}

func claudeRelease(ctx context.Context) (release, error) {
	channel := "latest"
	home := os.Getenv("CLAUDE_CONFIG_DIR")
	if home == "" {
		dir, _ := os.UserHomeDir()
		if dir != "" {
			home = filepath.Join(dir, ".claude")
		}
	}
	if home != "" {
		var settings struct {
			Channel string `json:"autoUpdatesChannel"`
		}
		if data, err := os.ReadFile(filepath.Join(home, "settings.json")); err == nil &&
			json.Unmarshal(data, &settings) == nil && settings.Channel == "stable" {
			channel = "stable"
		}
	}
	data, err := metadata(ctx, claudeReleases+"/"+channel)
	if err != nil {
		return release{}, fmt.Errorf("Claude release lookup failed: %w", err)
	}
	version := strings.TrimSpace(string(data))
	if !validVersion(version) {
		return release{}, errors.New("Unexpected Claude release version")
	}
	base := claudeReleases + "/" + version
	data, err = metadata(ctx, base+"/manifest.json")
	if err != nil {
		return release{}, fmt.Errorf("Claude manifest lookup failed: %w", err)
	}
	var manifest struct {
		Version   string `json:"version"`
		Platforms map[string]struct {
			Binary   string `json:"binary"`
			Checksum string `json:"checksum"`
			Size     int64  `json:"size"`
		} `json:"platforms"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil {
		return release{}, err
	}
	platform, wantBinary, err := claudePlatform(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		return release{}, err
	}
	asset := manifest.Platforms[platform]
	if manifest.Version != version || asset.Binary != wantBinary || !validDigest(asset.Checksum) || asset.Size <= 0 {
		return release{}, fmt.Errorf("Claude release has no verified binary for %s", platform)
	}
	return release{version: version, url: base + "/" + platform + "/" + asset.Binary, digest: strings.ToLower(asset.Checksum), size: asset.Size}, nil
}

func agyRelease(ctx context.Context) (release, error) {
	platform, err := agyManifestPlatform(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		return release{}, err
	}
	data, err := metadata(ctx, agyReleases+"/manifests/"+platform+".json")
	if err != nil {
		return release{}, fmt.Errorf("Antigravity release lookup failed: %w", err)
	}
	var info struct {
		Version string `json:"version"`
		URL     string `json:"url"`
		Digest  string `json:"sha512"`
	}
	if err := json.Unmarshal(data, &info); err != nil {
		return release{}, err
	}
	asset, err := url.Parse(info.URL)
	if err != nil || asset.Scheme != "https" || asset.Host != "storage.googleapis.com" ||
		asset.User != nil || !strings.HasPrefix(asset.Path, "/antigravity-public/antigravity-cli/"+info.Version+"-") {
		return release{}, errors.New("Antigravity release has an unexpected download URL")
	}
	digest, err := hex.DecodeString(info.Digest)
	if err != nil || len(digest) != 64 || !validVersion(info.Version) {
		return release{}, errors.New("Antigravity release has an invalid version or checksum")
	}
	return release{
		version: info.Version, url: asset.String(), digest: strings.ToLower(info.Digest),
		archive: strings.HasSuffix(asset.Path, ".tar.gz"), sha512: true,
	}, nil
}

func agyManifestPlatform(goos, arch string) (string, error) {
	if goos == "darwin" && (arch == "amd64" || arch == "arm64") {
		return "darwin_" + arch, nil
	}
	if goos == "windows" && arch == "amd64" {
		return "windows_amd64", nil
	}
	if goos == "windows" && arch == "arm64" {
		return "windows_arm64", nil
	}
	return "", errors.New("Unsupported Antigravity platform")
}
