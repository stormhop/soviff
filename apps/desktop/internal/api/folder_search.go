package api

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func searchFolder(ctx context.Context, root, dir, query string, opts fileSearchOptions) ([]fileMatch, error) {
	rows := []fileMatch{}
	if query == "" {
		return rows, nil
	}
	matcher := compileFallbackMatcher(query, opts)
	if matcher == nil {
		return nil, errors.New("Invalid search pattern")
	}
	base, err := os.OpenRoot(root)
	if err != nil {
		return nil, err
	}
	defer base.Close()
	if dir == "" {
		dir = "."
	}
	if err = sidebarPath(base, dir, true); err != nil {
		return nil, err
	}
	include, exclude := searchPatterns(opts.Include), searchPatterns(opts.Exclude)
	err = fs.WalkDir(base.FS(), filepath.ToSlash(dir), func(path string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			if path == dir {
				return err
			}
			return nil
		}
		if d.IsDir() {
			if strings.EqualFold(d.Name(), ".git") || d.Name() == "node_modules" {
				return fs.SkipDir
			}
			return nil
		}
		matches := func(glob string) bool { return matchesSearchGlob(glob, path) }
		if !d.Type().IsRegular() || len(include) > 0 && !slices.ContainsFunc(include, matches) || slices.ContainsFunc(exclude, matches) {
			return nil
		}
		info, e := d.Info()
		const limit = 2 << 20
		if e != nil || info.Size() > limit {
			return nil
		}
		f, e := base.Open(filepath.FromSlash(path))
		if e != nil {
			return nil
		}
		defer f.Close()
		scanner := bufio.NewScanner(io.LimitReader(f, limit+1))
		scanner.Buffer(nil, limit+1)
		for line := 1; scanner.Scan(); line++ {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if bytes.IndexByte(scanner.Bytes(), 0) >= 0 {
				return nil
			}
			text := scanner.Text()
			spans := matcher.FindAllStringIndex(text, maxSearchMatches+1-len(rows))
			if len(spans) == 0 {
				continue
			}
			snippet := lineSnippets(text)
			for _, span := range spans {
				value, start, end, column := snippet(span[0], span[1])
				rows = append(rows, fileMatch{Path: path, Line: line, Text: value, Start: start, End: end, Column: column})
				if len(rows) > maxSearchMatches {
					return fs.SkipAll
				}
			}
		}
		return scanner.Err()
	})
	return rows, err
}
