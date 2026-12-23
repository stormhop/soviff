package api

import (
	"bufio"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/stormhop/soviff/apps/desktop/internal/provider"
)

func workspaceFiles(ctx context.Context, root *os.Root, folder, ignored bool, scope string) ([]string, error) {
	paths := []string{}
	if scope == "" {
		scope = "."
	}
	if workspaceRelativePath(scope, true) != nil {
		return nil, errors.New("Invalid index path")
	}
	scope = filepath.ToSlash(scope)
	limit := 200000
	if ignored {
		limit = 50000
	}
	if folder {
		if ignored {
			return paths, nil
		}
		err := fs.WalkDir(root.FS(), scope, func(path string, d fs.DirEntry, err error) error {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			if d.IsDir() {
				if strings.EqualFold(d.Name(), ".git") {
					return fs.SkipDir
				}
				return nil
			}
			if d.Type().IsRegular() {
				paths = append(paths, path)
			}
			if len(paths) >= limit {
				return fs.SkipAll
			}
			return nil
		})
		return paths, err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	args := []string{"--literal-pathspecs", "ls-files", "-z", "--deduplicate", "--exclude-standard"}
	if ignored {
		args = append(args, "-oi")
	} else {
		args = append(args, "-co")
	}
	args = append(args, "--", scope)
	cmd := exec.CommandContext(ctx, "git", args...)
	hideCmdWindow(cmd)
	cmd.Dir = root.Name()
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	release, err := provider.StartCancellable(cmd)
	if err != nil {
		return nil, err
	}
	defer release()
	reader := bufio.NewReader(out)
	for len(paths) < limit {
		path, e := reader.ReadString(0)
		if e != nil {
			if !errors.Is(e, io.EOF) {
				cancel()
				cmd.Wait()
				return nil, e
			}
			break
		}
		path = strings.TrimSuffix(path, "\x00")
		if filepath.IsLocal(path) {
			paths = append(paths, path)
		}
	}
	if len(paths) == limit {
		cancel()
		cmd.Wait()
		return paths, nil
	}
	return paths, cmd.Wait()
}
