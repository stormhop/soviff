package workspaces

import (
	"context"
	"errors"
	"fmt"
	"github.com/stormhop/soviff/apps/desktop/internal/dirlink"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func ValidWorktreePath(raw string) bool {
	return literalPath(raw) != ""
}

func literalPath(raw string) string {
	p := strings.TrimRight(strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/"), "./"), "/")
	if !fs.ValidPath(p) || p == "." || strings.IndexByte(p, 0) >= 0 || len(p) > 1 && p[1] == ':' {
		return ""
	}
	for _, s := range strings.Split(p, "/") {
		if strings.EqualFold(s, ".git") {
			return ""
		}
	}
	return p
}

type copyBudget struct {
	entries int
	bytes   int64
}

var errBudget = errors.New("include copy budget exceeded")

func measure(ctx context.Context, src string, b *copyBudget) (int64, error) {
	var size int64
	err := filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if b.entries <= 0 {
			return errBudget
		}
		b.entries--
		if d.Type().IsRegular() {
			info, err := d.Info()
			if err != nil {
				return err
			}
			size += info.Size()
		}
		return nil
	})
	return size, err
}
func copyTree(ctx context.Context, src, dst string) error {
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		info, err := d.Info()
		if err != nil {
			return err
		}
		switch {
		case d.IsDir():
			return os.Mkdir(target, info.Mode().Perm()|0700)
		case info.Mode()&os.ModeSymlink != 0:
			link, err := os.Readlink(path)
			if err != nil {
				return err
			}
			return os.Symlink(link, target)
		case info.Mode().IsRegular():
			in, err := os.Open(path)
			if err != nil {
				return err
			}
			defer in.Close()
			out, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
			if err != nil {
				return err
			}
			_, err = io.Copy(out, in)
			return errors.Join(err, out.Close())
		default:
			return fmt.Errorf("Unsupported file %s", path)
		}
	})
}
func ApplyPaths(ctx context.Context, root, dest string, personal, shared []string) ([]string, error) {
	root, dest = filepath.Clean(root), filepath.Clean(dest)
	var warnings []string
	budget := copyBudget{50000, 2 << 30}
	apply := func(raw, kind string) error {
		p := literalPath(raw)
		if p == "" {
			return nil
		}
		src, dst := filepath.Join(root, p), filepath.Join(dest, p)
		for parent := filepath.Dir(dst); parent != dest; parent = filepath.Dir(parent) {
			if parent == filepath.Dir(parent) {
				return errors.New("Worktree path is outside destination")
			}
			info, err := os.Lstat(parent)
			if err == nil && !info.IsDir() {
				return nil
			}
			if err != nil && !os.IsNotExist(err) {
				return err
			}
		}
		if _, err := os.Lstat(dst); err == nil {
			return nil
		} else if !os.IsNotExist(err) {
			return err
		}
		resolved, err := filepath.EvalSymlinks(src)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, resolved)
		if err != nil || !filepath.IsLocal(rel) || literalPath(rel) == "" {
			return nil
		}
		if err = exec.CommandContext(ctx, "git", "-C", root, "check-ignore", "-q", "--", p).Run(); err != nil {
			return ctx.Err()
		}
		info, err := os.Stat(resolved)
		if err != nil {
			return err
		}
		if kind == "share" && !info.IsDir() {
			return nil
		}
		if err = os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			return err
		}
		if kind == "share" {
			return dirlink.Create(resolved, dst)
		}
		var size int64
		if kind == "include" {
			size, err = measure(ctx, resolved, &budget)
			if errors.Is(err, errBudget) {
				warnings = append(warnings, p+": "+err.Error())
				return nil
			}
			if err != nil {
				return err
			}
		}
		if err := clonePath(resolved, dst); err == nil {
			return nil
		}
		if kind == "include" {
			if size > budget.bytes {
				warnings = append(warnings, p+": "+errBudget.Error())
				return nil
			}
			budget.bytes -= size
		}
		temp, err := os.MkdirTemp(filepath.Dir(dst), ".soviff-copy-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(temp)
		staged := filepath.Join(temp, "copy")
		if err := copyTree(ctx, resolved, staged); err != nil {
			return err
		}
		if _, err := os.Lstat(dst); err == nil {
			return nil
		} else if !os.IsNotExist(err) {
			return err
		}
		return os.Rename(staged, dst)
	}
	for _, p := range personal {
		if err := apply(p, "copy"); err != nil {
			return warnings, err
		}
	}
	for _, p := range shared {
		if err := apply(p, "share"); err != nil {
			return warnings, err
		}
	}
	data, err := smallFile(root, ".worktreeinclude")
	if os.IsNotExist(err) {
		return warnings, nil
	}
	if err != nil {
		return append(warnings, err.Error()), nil
	}
	seen := map[string]bool{}
	for _, line := range strings.Split(string(data), "\n") {
		p := literalPath(line)
		if p == "" || strings.HasPrefix(p, "#") || strings.HasPrefix(p, "!") || strings.ContainsAny(p, "*?") || seen[p] {
			continue
		}
		seen[p] = true
		if err := apply(p, "include"); err != nil {
			return warnings, err
		}
		if len(seen) >= 1000 {
			break
		}
	}
	return warnings, nil
}
