package gitlab

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stormhop/soviff/apps/desktop/internal/testcli"
)

func TestGitLabImagePathsAndLimits(t *testing.T) {
	const prefix = "/uploads/648d97c6eef5fc5df8d1004565b3ee5a/"
	for _, s := range []string{"", "//evil.test" + prefix + "a.png", "https://gitlab.example.test" + prefix + "a.png", prefix + "%2fother", prefix + "%2e%2e", prefix + "a/b", prefix + "image?url=unsafe", prefix + "bad%00name", prefix + "bad%5cname", "/api/v4/projects/org%2Fapp/issues"} {
		if _, err := mediaEndpoint("org/app", s); err == nil {
			t.Errorf("accepted path %s", s)
		}
	}
	for _, s := range []string{"", "some text", "<svg><script>alert(1)</script></svg>", "\x89PNG\r\n\x1a\n" + strings.Repeat("x", maxAvatarBytes)} {
		if _, _, err := readImage(strings.NewReader(s), maxAvatarBytes); err == nil {
			t.Errorf("accepted image with %d bytes", len(s))
		}
	}
	if _, err := mediaEndpoint("org/../app", prefix+"file.png"); err == nil {
		t.Error("accepted invalid repository")
	}
	if _, err := mediaEndpoint("", "/uploads/user/avatar/2/face.jpg"); err != nil {
		t.Fatal(err)
	}
}

func TestGitLabCLIImageUsesConfiguredHost(t *testing.T) {
	t.Setenv("GITLAB_HOST", "gitlab.example.test")
	dir := t.TempDir()
	testcli.Script(t, filepath.Join(dir, "glab"), `#!/bin/sh
[ "$*" = "api --hostname gitlab.example.test projects/org%2Fapp/uploads/648d97c6eef5fc5df8d1004565b3ee5a/chart.png" ] || exit 9
printf '\211PNG\r\n\032\nimage'
`)
	testcli.PrependPath(t, dir)
	raw, kind, err := Image(context.Background(), "org/app", "/uploads/648d97c6eef5fc5df8d1004565b3ee5a/chart.png")
	if err != nil || kind != "image/png" || !strings.HasSuffix(string(raw), "image") {
		t.Fatalf("CLI image %s %v", kind, err)
	}
}
