package api

import (
	"context"
	"os"
	"path/filepath"
	"strings"
)

func commonGitDir(gitDir string) string {
	data, err := os.ReadFile(filepath.Join(gitDir, "commondir"))
	if err != nil {
		return resolveRealPath(gitDir)
	}
	common := strings.TrimSpace(string(data))
	if !filepath.IsAbs(common) {
		common = filepath.Join(gitDir, common)
	}
	return resolveRealPath(common)
}

func linkedWorktreeAt(commonDir, path string) bool {
	marker := filepath.Join(path, ".git")
	info, err := os.Lstat(marker)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 64*1024 {
		return false
	}
	data, err := os.ReadFile(marker)
	if err != nil {
		return false
	}
	target, ok := strings.CutPrefix(strings.TrimSpace(string(data)), "gitdir: ")
	if !ok {
		return false
	}
	if !filepath.IsAbs(target) {
		target = filepath.Join(path, target)
	}
	return resolveRealPath(filepath.Dir(target)) == filepath.Join(commonDir, "worktrees")
}

func stageAllFiles(ctx context.Context, repo string) (string, error) {
	out, err := gitWithContext(ctx, gitWriteTimeout, repo, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return "", err
	}
	args := []string{"--no-literal-pathspecs", "add", "-A", "--", "."}
	commonDir := ""
	for _, path := range strings.Split(out, "\x00") {
		if !strings.HasSuffix(path, "/") {
			continue
		}
		if commonDir == "" {
			gitDir, err := resolveGitDir(repo)
			if err != nil {
				return "", err
			}
			commonDir = commonGitDir(gitDir)
		}
		if linkedWorktreeAt(commonDir, filepath.Join(repo, path)) {
			args = append(args, ":(exclude,literal)"+strings.TrimSuffix(path, "/"))
		}
	}
	return gitWithContext(ctx, gitWriteTimeout, repo, args...)
}
