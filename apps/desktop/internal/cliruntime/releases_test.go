package cliruntime

import "testing"

func TestCodexPackageAssets(t *testing.T) {
	cases := []struct {
		goos string
		arch string
		want string
	}{
		{"darwin", "arm64", "codex-package-aarch64-apple-darwin.tar.gz"},
		{"darwin", "amd64", "codex-package-x86_64-apple-darwin.tar.gz"},
		{"windows", "amd64", "codex-package-x86_64-pc-windows-msvc.tar.gz"},
		{"windows", "arm64", "codex-package-aarch64-pc-windows-msvc.tar.gz"},
	}
	for _, tc := range cases {
		got, err := codexPackageAsset(tc.goos, tc.arch)
		if err != nil || got != tc.want {
			t.Errorf("asset for %s/%s = %q, %v, want %q", tc.goos, tc.arch, got, err, tc.want)
		}
	}
	if _, err := codexPackageAsset("linux", "amd64"); err == nil {
		t.Fatal("unsupported Codex OS was accepted")
	}
}

func TestClaudePlatforms(t *testing.T) {
	cases := []struct {
		goos     string
		arch     string
		platform string
		binary   string
	}{
		{"darwin", "arm64", "darwin-arm64", "claude"},
		{"darwin", "amd64", "darwin-x64", "claude"},
		{"windows", "amd64", "win32-x64", "claude.exe"},
		{"windows", "arm64", "win32-arm64", "claude.exe"},
	}
	for _, tc := range cases {
		platform, binary, err := claudePlatform(tc.goos, tc.arch)
		if err != nil || platform != tc.platform || binary != tc.binary {
			t.Errorf("platform for %s/%s = %q %q %v", tc.goos, tc.arch, platform, binary, err)
		}
	}
	if _, _, err := claudePlatform("linux", "amd64"); err == nil {
		t.Fatal("unsupported Claude Code OS was accepted")
	}
}

func TestAntigravityManifestPlatforms(t *testing.T) {
	cases := []struct {
		goos string
		arch string
		want string
	}{
		{"darwin", "arm64", "darwin_arm64"},
		{"darwin", "amd64", "darwin_amd64"},
		{"windows", "amd64", "windows_amd64"},
		{"windows", "arm64", "windows_arm64"},
	}
	for _, tc := range cases {
		got, err := agyManifestPlatform(tc.goos, tc.arch)
		if err != nil || got != tc.want {
			t.Errorf("manifest for %s/%s = %q, %v, want %q", tc.goos, tc.arch, got, err, tc.want)
		}
	}
	if _, err := agyManifestPlatform("linux", "amd64"); err == nil {
		t.Fatal("unsupported Antigravity OS was accepted")
	}
}
