package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/workspaces"
)

var badgeColorPattern = regexp.MustCompile("^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6})$")

func worktreeDirectory(path string) (string, error) {
	if path == "" {
		return "", nil
	}
	if path == "~" || strings.HasPrefix(path, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		path = filepath.Join(home, strings.TrimPrefix(path, "~"))
	}
	if !filepath.IsAbs(path) {
		return "", errors.New("Enter an absolute path or a path starting with ~/")
	}
	path = filepath.Clean(path)
	info, err := os.Stat(path)
	if err != nil && !os.IsNotExist(err) || err == nil && !info.IsDir() {
		return "", errors.New("Choose a valid worktree directory")
	}
	return path, nil
}

func validateWorktreeBase(repo, ref string) error {
	if ref != "" {
		if _, err := commitRef(repo, ref); err != nil {
			return errors.New("Choose an existing branch, tag or commit")
		}
	}
	return nil
}

func validateBranchPrefix(repo, prefix string) error {
	if prefix == "" {
		return nil
	}
	name := prefix + "example"
	if out, err := git(repo, "check-ref-format", "--branch", name); err != nil || strings.TrimSpace(out) != name {
		return errors.New("Invalid branch prefix")
	}
	return nil
}

func validateProjectSettings(p *model.Project, fields map[string]json.RawMessage) error {
	if fields["displayName"] != nil {
		p.DisplayName = strings.TrimSpace(p.DisplayName)
		if p.DisplayName == "" {
			return errors.New("Enter a project name")
		}
	}
	if fields["badgeColor"] != nil && !badgeColorPattern.MatchString(p.BadgeColor) {
		return errors.New("Enter a hex color such as #2563eb")
	}
	if fields["icon"] != nil && p.Icon != nil && p.Icon.Type == "image" {
		_, payload, _ := strings.Cut(p.Icon.Src, ",")
		data, err := base64.StdEncoding.DecodeString(payload)
		if err != nil || len(data) > maxLocalProjectIconBytes {
			return errors.New("Choose a PNG, JPEG or WebP image under 192 KiB")
		}
		icon := encodeProjectIconBytes(data, "", "")
		if icon == nil || icon.Src != p.Icon.Src {
			return errors.New("Could not read the image")
		}
		p.Icon = icon
	}
	if fields["branchPrefix"] != nil {
		if err := validateBranchPrefix(p.Path, p.BranchPrefix); err != nil {
			return err
		}
	}
	if fields["worktreeBaseRef"] != nil {
		p.WorktreeBaseRef = strings.TrimSpace(p.WorktreeBaseRef)
		if err := validateWorktreeBase(p.Path, p.WorktreeBaseRef); err != nil {
			return err
		}
	}
	if fields["worktreeBasePath"] != nil && p.WorktreeBasePath != "" {
		dir, err := worktreeDirectory(p.WorktreeBasePath)
		if err != nil {
			return err
		}
		parent, err := resolveProspectivePath(dir)
		if err != nil || ensureOutsideRepository(p.Path, parent) != nil {
			return errors.New("Choose a worktree directory outside the repository")
		}
		p.WorktreeBasePath = dir
	}
	if fields["sparsePresets"] != nil {
		for name, dirs := range p.SparsePresets {
			if strings.TrimSpace(name) == "" || len(dirs) == 0 {
				return errors.New("Each preset needs a name and at least one path")
			}
			for _, dir := range dirs {
				if !workspaces.ValidWorktreePath(dir) {
					return errors.New("Enter paths relative to the repository root")
				}
			}
		}
	}
	if fields["sharedPaths"] != nil {
		return validateSharedPaths(p.Path, p.SharedPaths)
	}
	return nil
}

func validateSharedPaths(root string, paths []string) error {
	var existing []string
	for _, path := range paths {
		if !workspaces.ValidWorktreePath(path) {
			return errors.New("Enter paths relative to the repository root")
		}
		if _, err := os.Lstat(filepath.Join(root, path)); !os.IsNotExist(err) {
			existing = append(existing, path)
		}
	}
	if len(existing) == 0 {
		return nil
	}
	input := strings.NewReader(strings.Join(existing, "\x00") + "\x00")
	ignored, err := gitCommand(context.Background(), 5*time.Second, root, input, nil, "--no-literal-pathspecs", "check-ignore", "--stdin", "-z")
	if err != nil || strings.Count(ignored, "\x00") != len(existing) {
		return errors.New("Only files and folders ignored by Git can be copied")
	}
	return nil
}
