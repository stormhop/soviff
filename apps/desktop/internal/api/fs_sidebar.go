package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/stormhop/soviff/apps/desktop/internal/model"
	"github.com/stormhop/soviff/apps/desktop/internal/ports"
	"github.com/stormhop/soviff/apps/desktop/internal/provider"
	"github.com/stormhop/soviff/apps/desktop/internal/store"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

type explorerEntry struct {
	Path      string `json:"path"`
	Directory bool   `json:"directory"`
	Ignored   bool   `json:"ignored"`
}

func workspaceRelativePath(path string, allowRoot bool) error {
	if (path == "" || path == ".") && allowRoot {
		return nil
	}
	if !cleanRelativePath(path) {
		return errors.New("Choose a path inside the workspace")
	}
	for _, part := range strings.Split(filepath.ToSlash(path), "/") {
		if strings.EqualFold(part, ".git") {
			return errors.New("Git metadata is protected")
		}
	}
	return nil
}

func sidebarPath(root *os.Root, path string, allowRoot bool) error {
	if err := workspaceRelativePath(path, allowRoot); err != nil {
		return err
	}
	if (path == "" || path == ".") && allowRoot {
		return nil
	}
	dir := ""
	for _, part := range strings.Split(filepath.ToSlash(path), "/") {
		dir = filepath.Join(dir, part)
		fi, e := root.Lstat(dir)
		if e != nil && !os.IsNotExist(e) {
			return e
		}
		if fi != nil && fi.Mode()&os.ModeSymlink != 0 {
			return errors.New("Symbolic links cannot be followed")
		}
	}
	return nil
}
func fileLineCounts(ctx context.Context, root *os.Root, paths []string) (map[string]int, error) {
	if len(paths) > 32 {
		return nil, errors.New("Too many files")
	}
	counts := map[string]int{}
	for _, path := range paths {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if sidebarPath(root, path, false) != nil {
			continue
		}
		info, e := root.Lstat(path)
		if e != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 {
			continue
		}
		file, e := root.OpenFile(path, openReadOnlyNoFollow, 0)
		if e != nil {
			continue
		}
		data, e := io.ReadAll(io.LimitReader(file, (2<<20)+1))
		file.Close()
		if e == nil && len(data) <= 2<<20 {
			counts[path], _ = lineStats(data)
		}
	}
	return counts, nil
}

func ignoredChildren(ctx context.Context, root, dir, paths string, count int) map[string]bool {
	if count == 0 {
		return nil
	}
	check := func(fast bool) (map[string]bool, error) {
		args := []string{"--no-literal-pathspecs", "check-ignore", "--stdin", "-z"}
		if fast {
			args = append(args, "--no-index")
		}
		out, err := gitCommand(ctx, 5*time.Second, root, strings.NewReader(paths), nil, args...)
		if err != nil {
			return nil, err
		}
		ignored := make(map[string]bool)
		for p := range strings.SplitSeq(out, "\x00") {
			if p != "" {
				ignored[p] = true
			}
		}
		return ignored, nil
	}
	if count >= 256 {
		ignored, err := check(true)
		if err != nil {
			return nil
		}
		pattern := ":(top,glob)*"
		if dir != "." {
			pattern = ":(top,glob)" + strings.NewReplacer("\\", "\\\\", "*", "\\*", "?", "\\?", "[", "\\[").Replace(dir) + "/*"
		}
		tracked, e := gitCommand(ctx, 5*time.Second, root, nil, nil, "--no-literal-pathspecs", "ls-files", "--cached", "-z", "--", pattern)
		if e == nil {
			for p := range strings.SplitSeq(tracked, "\x00") {
				delete(ignored, p)
			}
			return ignored
		}
	}
	ignored, _ := check(false)
	return ignored
}

func explorerList(ctx context.Context, root *os.Root, dir string) ([]explorerEntry, error) {
	if dir == "" {
		dir = "."
	}
	if err := workspaceRelativePath(dir, true); err != nil {
		return nil, err
	}
	fullDir := root.Name()
	if dir != "." {
		fullDir = filepath.Join(fullDir, dir)
	}
	entries, err := os.ReadDir(fullDir)
	if err != nil {
		return nil, err
	}
	rows := []explorerEntry{}
	var paths strings.Builder
	for _, entry := range entries {
		if strings.EqualFold(entry.Name(), ".git") {
			continue
		}
		p := filepath.ToSlash(filepath.Join(dir, entry.Name()))
		isDir := entry.IsDir()
		if !isDir && entry.Type()&os.ModeSymlink != 0 {
			if info, statErr := os.Stat(filepath.Join(fullDir, entry.Name())); statErr == nil && info.IsDir() {
				isDir = true
			}
		}
		rows = append(rows, explorerEntry{Path: p, Directory: isDir})
		paths.WriteString(p)
		paths.WriteByte(0)
	}
	hidden := ignoredChildren(ctx, root.Name(), dir, paths.String(), len(rows))
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	for i := range rows {
		rows[i].Ignored = hidden[rows[i].Path]
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Directory != rows[j].Directory {
			return rows[i].Directory
		}
		return rows[i].Path < rows[j].Path
	})
	return rows, nil
}

const maxSearchMatches = 2000

type fileMatch struct {
	Path   string `json:"path"`
	Line   int    `json:"line"`
	Text   string `json:"text"`
	Start  int    `json:"start,omitempty"`
	End    int    `json:"end,omitempty"`
	Column int    `json:"column,omitempty"`
}

type fileSearchResult struct {
	Matches   []fileMatch `json:"matches"`
	Truncated bool        `json:"truncated"`
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

func lineSnippets(raw string) func(int, int) (string, int, int, int) {
	line := strings.TrimRight(raw, "\r\n")
	left := len(line) - len(strings.TrimLeftFunc(line, unicode.IsSpace))
	right := len(strings.TrimRightFunc(line, unicode.IsSpace))
	previous, column := 0, 1
	return func(start, end int) (string, int, int, int) {
		start = min(len(line), max(0, start))
		end = min(len(line), max(start, end))
		if start < previous {
			previous, column = 0, 1
		}
		column += utf8.RuneCountInString(line[previous:start])
		previous = start
		lo, hi := start, start
		for n := 0; n < 24 && lo > left; n++ {
			_, size := utf8.DecodeLastRuneInString(line[:lo])
			lo -= size
		}
		for n := 0; n < 120 && hi < end; n++ {
			_, size := utf8.DecodeRuneInString(line[hi:])
			hi += size
		}
		for n := 0; n < 80 && hi < max(right, end); n++ {
			_, size := utf8.DecodeRuneInString(line[hi:])
			hi += size
		}
		prefix, suffix := "", ""
		if lo > left {
			prefix = "..."
		}
		if hi < max(right, end) {
			suffix = "..."
		}
		snippet := prefix + line[lo:hi] + suffix
		offset := len(prefix) + utf16Len(line[lo:start])
		return snippet, offset, offset + utf16Len(line[start:min(end, hi)]), column
	}
}

func compileFallbackMatcher(query string, opts fileSearchOptions) *regexp.Regexp {
	if query == "" {
		return nil
	}
	pattern := query
	if !opts.Regex {
		pattern = regexp.QuoteMeta(pattern)
	}
	if opts.WholeWord {
		pattern = `\b(?:` + pattern + `)\b`
	}
	if !opts.CaseSensitive {
		pattern = "(?i)" + pattern
	}
	re, err := regexp.Compile(pattern)
	if err != nil {
		return nil
	}
	return re
}

type fileSearchOptions struct {
	CaseSensitive bool   `json:"caseSensitive"`
	WholeWord     bool   `json:"wholeWord"`
	Regex         bool   `json:"regex"`
	Include       string `json:"include"`
	Exclude       string `json:"exclude"`
}

func (o fileSearchOptions) flags(regexFlag string) []string {
	var flags []string
	if o.Regex {
		if regexFlag != "" {
			flags = append(flags, regexFlag)
		}
	} else {
		flags = append(flags, "-F")
	}
	if !o.CaseSensitive {
		flags = append(flags, "-i")
	}
	if o.WholeWord {
		flags = append(flags, "-w")
	}
	return flags
}

func searchPatterns(value string) []string {
	var result []string
	for part := range strings.SplitSeq(value, ",") {
		if pattern := strings.TrimSpace(part); pattern != "" {
			result = append(result, pattern)
		}
	}
	return result
}

func matchesSearchGlob(pattern, path string) bool {
	if !strings.Contains(pattern, "/") {
		match, _ := filepath.Match(pattern, filepath.Base(path))
		return match
	}
	patterns, segments := strings.Split(pattern, "/"), strings.Split(filepath.ToSlash(path), "/")
	matched := make([]bool, len(segments)+1)
	matched[0] = true
	for _, part := range patterns {
		if part == "**" {
			for i := range segments {
				matched[i+1] = matched[i+1] || matched[i]
			}
			continue
		}
		for i := len(segments) - 1; i >= 0; i-- {
			ok, _ := filepath.Match(part, segments[i])
			matched[i+1] = matched[i] && ok
		}
		matched[0] = false
	}
	return matched[len(segments)]
}

func grepFiles(ctx context.Context, root, dir, query string, opts fileSearchOptions) ([]fileMatch, error) {
	if _, err := os.Stat(filepath.Join(root, ".git")); err != nil {
		return grepFilesWith(ctx, root, dir, query, "-E", false, opts)
	}
	rows, err := grepFilesWith(ctx, root, dir, query, "-P", true, opts)
	if err != nil && opts.Regex && strings.Contains(err.Error(), "Perl-compatible") {
		return grepFilesWith(ctx, root, dir, query, "-E", true, opts)
	}
	return rows, err
}

func grepFilesWith(ctx context.Context, root, dir, query, regexFlag string, gitRepo bool, opts fileSearchOptions) ([]fileMatch, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	common := append(opts.flags(regexFlag), "-e", query, "--", dir)
	cmd := exec.CommandContext(ctx, "git", append([]string{"grep", "--threads=2", "-n", "-I", "-z", "--no-color", "--untracked"}, common...)...)
	if !gitRepo {
		cmd = exec.CommandContext(ctx, "grep", append([]string{"--null", "-rnIH", "--exclude-dir=.git", "--exclude-dir=node_modules"}, common...)...)
	}
	hideCmdWindow(cmd)
	cmd.Dir = root
	var diagnostic bytes.Buffer
	cmd.Stderr = &diagnostic
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	release, err := provider.StartCancellable(cmd)
	if err != nil {
		return nil, err
	}
	defer release()
	scanner := bufio.NewScanner(out)
	scanner.Buffer(make([]byte, 8192), 8<<20)
	rows := []fileMatch{}
	include, exclude := searchPatterns(opts.Include), searchPatterns(opts.Exclude)
	matcher := compileFallbackMatcher(query, opts)
	for scanner.Scan() {
		line := scanner.Text()
		separator := ":"
		if gitRepo {
			separator = "\x00"
		}
		path, rest, ok := strings.Cut(line, "\x00")
		if !ok {
			continue
		}
		num, text, ok := strings.Cut(rest, separator)
		n, e := strconv.Atoi(num)
		if !ok || e != nil {
			continue
		}
		path = filepath.Clean(path)
		matches := func(pattern string) bool { return matchesSearchGlob(pattern, path) }
		if (len(include) != 0 && !slices.ContainsFunc(include, matches)) || slices.ContainsFunc(exclude, matches) {
			continue
		}
		cleanPath := strings.Clone(filepath.ToSlash(filepath.Clean(strings.TrimPrefix(path, "./"))))
		var spans [][]int
		if matcher != nil {
			spans = matcher.FindAllStringIndex(text, maxSearchMatches+1-len(rows))
		}
		if len(spans) == 0 {
			snippet := []rune(strings.TrimSpace(text))
			rows = append(rows, fileMatch{Path: cleanPath, Line: n, Text: string(snippet[:min(len(snippet), 512)])})
		} else {
			snippetFor := lineSnippets(text)
			for _, span := range spans {
				snippet, start, end, col := snippetFor(span[0], span[1])
				rows = append(rows, fileMatch{Path: cleanPath, Line: n, Text: snippet, Start: start, End: end, Column: col})
				if len(rows) > maxSearchMatches {
					break
				}
			}
		}
		if len(rows) > maxSearchMatches {
			break
		}
	}
	if len(rows) > maxSearchMatches || scanner.Err() != nil {
		cancel()
		cmd.Wait()
		if scanner.Err() != nil {
			return nil, scanner.Err()
		}
	} else if err = cmd.Wait(); err != nil {
		var exit *exec.ExitError
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if !errors.As(err, &exit) || exit.ExitCode() != 1 {
			if diagnostic.Len() > 0 {
				return nil, errors.New(strings.TrimSpace(diagnostic.String()))
			}
			return nil, err
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Path < rows[j].Path })
	return rows, nil
}

func searchFiles(ctx context.Context, root, dir, query string, opts fileSearchOptions) ([]fileMatch, error) {
	rows := []fileMatch{}
	if query == "" {
		return rows, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, err := exec.LookPath("rg"); err != nil {
		if runtime.GOOS == "windows" {
			if _, e := os.Stat(filepath.Join(root, ".git")); os.IsNotExist(e) {
				return searchFolder(ctx, root, dir, query, opts)
			}
		}
		return grepFiles(ctx, root, dir, query, opts)
	}
	args := append([]string{"--json", "--hidden", "--no-messages", "--sort", "path", "--max-filesize", "2M"}, opts.flags("")...)
	for _, pattern := range searchPatterns(opts.Include) {
		args = append(args, "--glob", pattern)
	}
	for _, pattern := range searchPatterns(opts.Exclude) {
		args = append(args, "--glob", "!"+pattern)
	}
	args = append(args, "--glob", "!.git")
	cmd := exec.CommandContext(ctx, "rg", append(args, "--", query, dir)...)
	hideCmdWindow(cmd)
	cmd.Dir = root
	var diagnostic bytes.Buffer
	cmd.Stderr = &diagnostic
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	release, err := provider.StartCancellable(cmd)
	if err != nil {
		return nil, err
	}
	defer release()
	lines := bufio.NewScanner(out)
	lines.Buffer(make([]byte, 8192), 8<<20)
	for lines.Scan() {
		if bytes.HasPrefix(lines.Bytes(), []byte(`{"type":"begin"`)) || bytes.HasPrefix(lines.Bytes(), []byte(`{"type":"end"`)) {
			continue
		}
		var v struct {
			Type string
			Data struct {
				Path, Lines struct{ Text string }
				Line        int `json:"line_number"`
				Submatches  []struct {
					Start int `json:"start"`
					End   int `json:"end"`
				} `json:"submatches"`
			}
		}
		if json.Unmarshal(lines.Bytes(), &v) == nil && v.Type == "match" {
			cleanPath := filepath.ToSlash(filepath.Clean(v.Data.Path.Text))
			if len(v.Data.Submatches) == 0 {
				snippet := []rune(strings.TrimSpace(v.Data.Lines.Text))
				rows = append(rows, fileMatch{Path: cleanPath, Line: v.Data.Line, Text: string(snippet[:min(len(snippet), 512)])})
			} else {
				snippetFor := lineSnippets(v.Data.Lines.Text)
				for _, sm := range v.Data.Submatches {
					snippet, start, end, col := snippetFor(sm.Start, sm.End)
					rows = append(rows, fileMatch{Path: cleanPath, Line: v.Data.Line, Text: snippet, Start: start, End: end, Column: col})
					if len(rows) > maxSearchMatches {
						break
					}
				}
			}
			if len(rows) > maxSearchMatches {
				cancel()
				cmd.Wait()
				return rows, nil
			}
		}
	}
	if err = lines.Err(); err != nil {
		cancel()
		cmd.Wait()
		return nil, err
	}
	err = cmd.Wait()
	var exit *exec.ExitError
	if errors.As(err, &exit) && (exit.ExitCode() == 1 || exit.ExitCode() == 2 && diagnostic.Len() == 0) {
		err = nil
	} else if err != nil && diagnostic.Len() > 0 {
		return nil, errors.New(strings.TrimSpace(diagnostic.String()))
	}
	return rows, err
}

type sessionPreview struct {
	Files       []store.ChatPreviewFile    `json:"files,omitempty"`
	FirstPrompt string                     `json:"firstPrompt"`
	Messages    []store.ChatPreviewMessage `json:"messages"`
}

func (a *API) sidebarRoute(ctx context.Context, route string, r Request) (result any, err error) {
	if a.Harness == nil || a.Harness.DB() == nil {
		return nil, errors.New("Workspace store unavailable")
	}
	db := a.Harness.DB()
	if route == "sessions/rebuild" {
		return true, db.RebuildChatSearch()
	}
	var w model.Workspace
	switch route {
	case "fs/chat-image", "fs/chat-visualization":
		w, err = a.Harness.chatFileWorkspace(r.WorkspaceID, r.ThreadID)
	case "sessions/search", "sessions/agents":
		if r.Action != "all" && !(route == "sessions/search" && r.Action == "projectless") {
			w, err = db.Workspace(r.WorkspaceID)
		}
	case "sessions/scan", "sessions/preview", "sessions/transcript", "sessions/original-workspace", "sessions/delete":
	default:
		w, err = a.Harness.availableWorkspace(r.WorkspaceID)
	}
	if err != nil {
		return nil, err
	}
	if route == "fs/link-target" || route == "fs/read-linked" {
		return a.chatFile(w, r, route == "fs/read-linked")
	}
	if route == "fs/chat-image" {
		return a.chatImage(w, r)
	}
	if route == "fs/chat-visualization" {
		return a.chatVisualization(w, r)
	}
	if strings.HasPrefix(route, "diff/") {
		return a.editorDiff(ctx, w, route, r)
	}
	if route == "git/submodule-changes" {
		return submoduleChanges(w.Path, r.Path, r.Mode)
	}
	if route == "sessions/search" {
		return db.SearchChatsInScope(w.ID, r.Action, r.Search)
	}
	if route == "sessions/scan" {
		scanner, err := a.sessionScanner()
		if err != nil {
			return nil, err
		}
		return scanner.Status(), nil
	}
	if route == "sessions/agents" {
		return a.agentSessions(ctx, w, r.Action, r.Search)
	}
	if route == "sessions/preview" {
		if r.ID != "" {
			messages, err := db.ChatMessages(r.ID, 0, true)
			if err != nil {
				return nil, err
			}
			first, err := db.ChatFirstPrompt(r.ID)
			if err != nil {
				return nil, err
			}
			files, err := db.ChatPreviewFiles(r.ID)
			if err != nil {
				return nil, err
			}
			return sessionPreview{FirstPrompt: first, Messages: messages, Files: files}, nil
		}
		scanner, err := a.sessionScanner()
		if err != nil {
			return nil, err
		}
		first, recent, ok := scanner.Preview(r.Path)
		if !ok {
			return nil, errors.New("The original session is unavailable")
		}
		messages := make([]store.ChatPreviewMessage, 0, len(recent))
		for _, m := range recent {
			role := "Assistant"
			if m.Role == "user" {
				role = "User"
			}
			messages = append(messages, store.ChatPreviewMessage{Role: role, Text: m.Text})
		}
		return sessionPreview{FirstPrompt: first, Messages: messages}, nil
	}
	readMessages := route == "sessions/transcript"
	if readMessages && r.ID != "" {
		if r.Action == "latest" {
			return db.ChatMessagesLatest(r.ID, r.Offset)
		}
		return db.ChatMessages(r.ID, r.Offset, false)
	}
	if route == "sessions/original-workspace" && r.ID != "" {
		path, err := db.ArchivedChatPath(r.ID)
		if err != nil {
			return nil, err
		}
		return a.Harness.originalSessionWorkspace(path)
	}
	if route == "sessions/original-workspace" || readMessages {
		scanner, err := a.sessionScanner()
		if err != nil {
			return nil, err
		}
		session, exchanges, ok := scanner.Load(r.Path)
		if !ok {
			return nil, errors.New("The original session is unavailable")
		}
		if !readMessages {
			return a.Harness.originalSessionWorkspace(session.Cwd)
		}
		skip := max(0, r.Offset)
		latest := r.Action == "latest"
		messages := make([]store.ChatPreviewMessage, 0, 50)
		for i := range exchanges {
			index := i
			if latest {
				index = len(exchanges) - 1 - i
			}
			exchange := exchanges[index]
			pair := [2]store.ChatPreviewMessage{{Role: "User", Text: exchange.Prompt}, {Role: "Assistant", Text: exchange.Answer}}
			if latest {
				pair[0], pair[1] = pair[1], pair[0]
			}
			for _, message := range pair {
				if message.Text == "" {
					continue
				}
				if skip > 0 {
					skip--
				} else if len(messages) < 50 {
					messages = append(messages, message)
				}
			}
			if len(messages) == 50 {
				break
			}
		}
		if latest {
			slices.Reverse(messages)
		}
		return messages, nil
	}
	if route == "sessions/import" {
		return a.importAgentSession(w, r.Path, r.ImportIntoCurrent)
	}
	if route == "sessions/delete" {
		if strings.TrimSpace(r.Path) == "" {
			return nil, errors.New("Choose a session to delete")
		}
		scanner, err := a.sessionScanner()
		if err != nil {
			return nil, err
		}
		session, _, ok := scanner.Load(r.Path)
		if !ok {
			return nil, errors.New("The original session is unavailable")
		}
		if r.ID != "" && r.ID != session.ID {
			return nil, errors.New("The session changed before deletion")
		}
		a.agentSessionImport.Lock()
		defer a.agentSessionImport.Unlock()
		locations, err := db.ThreadsByRemote([]string{session.ID})
		if err != nil {
			return nil, err
		}
		if threadID := locations[session.ID]; threadID != "" {
			h := a.Harness
			h.mu.Lock()
			if h.closed || h.active[threadID] != nil {
				h.mu.Unlock()
				return nil, errors.New("Stop the active chat before deleting its session")
			}
			var cancel context.CancelFunc
			ctx, cancel = context.WithCancel(ctx)
			h.active[threadID] = cancel
			h.historyChanges.Store(threadID, true)
			h.wg.Add(1)
			h.mu.Unlock()
			defer func() {
				cancel()
				h.mu.Lock()
				delete(h.active, threadID)
				h.historyChanges.Delete(threadID)
				h.mu.Unlock()
				h.wg.Done()
			}()
		}
		return true, scanner.Delete(r.Path, func(target string) error {
			return trashLocalPath(ctx, target)
		})
	}
	if route == "ports/open" {
		port, e := strconv.ParseUint(r.Text, 10, 16)
		if e != nil || port == 0 {
			return nil, errors.New("Invalid port")
		}
		address := "http://127.0.0.1:" + strconv.Itoa(int(port))
		if a.OpenExternalURL != nil {
			return true, a.OpenExternalURL(address)
		}
		return true, exec.CommandContext(ctx, "open", address).Run()
	}
	if route == "ports/list" || route == "ports/stop" {
		var rows []ports.Port
		var e error
		if runtime.GOOS == "windows" {
			owners, err := a.processOwners(ctx)
			if err != nil {
				return nil, err
			}
			rows, e = ports.ScanOwned(ctx, w.Path, owners, w.ID)
		} else {
			rows, e = ports.Scan(ctx, w.Path)
		}
		if e != nil || route == "ports/list" {
			return rows, e
		}
		pid, e := ports.Stoppable(rows, r.Text, r.Offset)
		if e != nil {
			return nil, e
		}
		return true, terminateProcess(pid)
	}
	if strings.HasPrefix(route, "git/") {
		if w.Kind == "folder" {
			return nil, errors.New("This workspace is a folder")
		}
		actual, e := Root(w.Path)
		if e != nil || resolveRealPath(actual) != resolveRealPath(w.Path) {
			return nil, errors.New("Workspace checkout has moved")
		}
		return a.sidebarGit(ctx, w.Path, route, r)
	}
	root, err := os.OpenRoot(w.Path)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if route == "fs/line-counts" {
		return fileLineCounts(ctx, root, r.Paths)
	}
	if route == "fs/index" {
		return workspaceFiles(ctx, root, w.Kind == "folder", r.Action == "ignored", r.Dir)
	}
	if route == "fs/list" {
		return explorerList(ctx, root, r.Dir)
	}
	if route == "fs/search" {
		dir := r.Dir
		if dir == "" {
			dir = "."
		}
		if err = workspaceRelativePath(dir, true); err != nil {
			return nil, err
		}
		rows, err := searchFiles(ctx, w.Path, dir, r.Search, r.FileSearch)
		if err != nil {
			return nil, err
		}
		truncated := len(rows) > maxSearchMatches
		if truncated {
			rows = rows[:maxSearchMatches]
		}
		return fileSearchResult{Matches: rows, Truncated: truncated}, nil
	}
	if route == "fs/read" || route == "fs/write" || route == "fs/reveal" || route == "fs/open-default" {
		if err = workspaceRelativePath(r.Path, false); err != nil {
			return nil, err
		}
		defer func() { err = missingFileCode(err) }()
		fullPath := filepath.Join(w.Path, r.Path)
		switch route {
		case "fs/read":
			if r.ExpectedMtime != "" {
				var info os.FileInfo
				if runtime.GOOS == "windows" {
					if err := sidebarPath(root, r.Path, false); err != nil {
						return nil, err
					}
					info, err = root.Stat(r.Path)
				} else {
					info, err = os.Stat(fullPath)
				}
				if err != nil {
					return nil, err
				}
				if info.Mode().IsRegular() && strconv.FormatInt(info.ModTime().UnixNano(), 10) == r.ExpectedMtime {
					if r.ExpectedHash == "" {
						return nil, nil
					}
					read := func() (editorFile, error) { return readEditorFilePath(fullPath) }
					if runtime.GOOS == "windows" {
						read = func() (editorFile, error) { return readEditorFile(root, r.Path) }
					}
					current, err := read()
					if err != nil {
						return nil, err
					}
					if current.Mtime == r.ExpectedMtime && current.Hash == r.ExpectedHash {
						return nil, nil
					}
					return current, nil
				}
			}
			if r.Mode == "prefetch" {
				info, err := os.Stat(fullPath)
				if err != nil {
					return nil, err
				}
				if !info.Mode().IsRegular() || info.Size() > 2<<20 {
					return nil, nil
				}
			}
			if runtime.GOOS == "windows" {
				return readEditorFile(root, r.Path)
			}
			return readEditorFilePath(fullPath)
		case "fs/write":
			if r.Action == "recreate" {
				return a.recreateEditorFile(root, r)
			}
			if runtime.GOOS == "windows" {
				return a.writeEditorFile(root, r)
			}
			return a.writeEditorFilePath(fullPath, r)
		case "fs/reveal":
			return true, openLocalFile(w.Path, r.Path, "finder")
		case "fs/open-default":
			return true, openLocalFile(w.Path, r.Path, "")
		}
	}
	if err = sidebarPath(root, r.Path, false); err != nil {
		return nil, err
	}
	switch route {
	case "fs/create":
		if r.Action == "folder" {
			return true, root.Mkdir(r.Path, 0755)
		}
		f, e := root.OpenFile(r.Path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if e != nil {
			return nil, e
		}
		return true, f.Close()
	case "fs/rename", "fs/duplicate":
		if err = sidebarPath(root, r.Name, false); err != nil {
			return nil, err
		}
		if route == "fs/rename" && r.Path != r.Name && strings.EqualFold(r.Path, r.Name) {
			if a, e := root.Lstat(r.Path); e == nil {
				if b, e := root.Lstat(r.Name); e == nil && os.SameFile(a, b) {
					return true, root.Rename(r.Path, r.Name)
				}
			}
		}
		if _, e := root.Lstat(r.Name); !os.IsNotExist(e) {
			return nil, errors.New("Destination already exists")
		}
		if route == "fs/rename" {
			return true, root.Rename(r.Path, r.Name)
		}
		src, e := root.Open(r.Path)
		if e != nil {
			return nil, e
		}
		defer src.Close()
		info, e := src.Stat()
		if e == nil && info.IsDir() {
			if isSubpath(r.Path, r.Name) {
				return nil, errors.New("Choose a destination outside the source directory")
			}
			source, e := root.OpenRoot(r.Path)
			if e != nil {
				return nil, e
			}
			defer source.Close()
			if e = root.Mkdir(r.Name, info.Mode().Perm()); e != nil {
				return nil, e
			}
			target, e := root.OpenRoot(r.Name)
			if e != nil {
				return nil, e
			}
			defer target.Close()
			e = fs.WalkDir(source.FS(), ".", func(path string, d fs.DirEntry, walkErr error) error {
				if walkErr != nil {
					return walkErr
				}
				if path == "." {
					return nil
				}
				if strings.EqualFold(d.Name(), ".git") {
					if d.IsDir() {
						return fs.SkipDir
					}
					return nil
				}
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if d.IsDir() {
					return target.Mkdir(path, 0755)
				}
				if d.Type()&fs.ModeSymlink != 0 {
					link, e := source.Readlink(path)
					if e != nil {
						return e
					}
					return target.Symlink(link, path)
				}
				if !d.Type().IsRegular() {
					return errors.New("Only regular files and folders can be duplicated")
				}
				input, e := source.Open(path)
				if e != nil {
					return e
				}
				defer input.Close()
				info, e := input.Stat()
				if e != nil {
					return e
				}
				output, e := target.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
				if e != nil {
					return e
				}
				_, e = io.Copy(output, input)
				return errors.Join(e, output.Close())
			})
			if e != nil {
				return nil, errors.Join(e, root.RemoveAll(r.Name))
			}
			return true, nil
		}
		if e != nil || !info.Mode().IsRegular() {
			return nil, errors.New("Choose a regular file")
		}
		dst, e := root.OpenFile(r.Name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
		if e != nil {
			return nil, e
		}
		_, e = io.Copy(dst, src)
		closeErr := dst.Close()
		if e != nil {
			root.Remove(r.Name)
			return nil, e
		}
		return true, closeErr
	case "fs/trash":
		return true, trashLocalPath(ctx, filepath.Join(w.Path, r.Path))
	}
	return nil, errors.New("Unknown workspace action")
}

func (a *API) serveWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	if a.Harness == nil || a.Harness.DB() == nil {
		http.Error(w, "Workspace store unavailable", 503)
		return
	}
	ws, err := a.Harness.availableWorkspace(r.URL.Query().Get("workspaceId"))
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	rel := r.URL.Query().Get("path")
	if err = workspaceRelativePath(rel, false); err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	var file *os.File
	if runtime.GOOS == "windows" {
		root, e := os.OpenRoot(ws.Path)
		if e != nil {
			http.Error(w, "Workspace unavailable", 400)
			return
		}
		defer root.Close()
		if e = sidebarPath(root, rel, false); e != nil {
			http.Error(w, e.Error(), 400)
			return
		}
		file, err = root.Open(rel)
	} else {
		file, err = os.Open(filepath.Join(ws.Path, rel))
	}
	if err != nil {
		if os.IsNotExist(err) {
			http.NotFound(w, r)
		} else {
			http.Error(w, err.Error(), 500)
		}
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.Error(w, "Expected a regular file", 400)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if mime := mimeTypeForPath(rel); mime != "" {
		w.Header().Set("Content-Type", mime)
	}
	http.ServeContent(w, r, filepath.Base(rel), info.ModTime(), file)
}

func (a *API) importFile(r *http.Request) error {
	if a.Harness == nil || a.Harness.DB() == nil {
		return errors.New("Workspace store unavailable")
	}
	w, e := a.Harness.availableWorkspace(r.URL.Query().Get("workspaceId"))
	if e != nil {
		return e
	}
	root, e := os.OpenRoot(w.Path)
	if e != nil {
		return e
	}
	defer root.Close()
	dest := r.URL.Query().Get("path")
	if e = sidebarPath(root, dest, false); e != nil {
		return e
	}
	id, e := newID()
	if e != nil {
		return e
	}
	tmp := filepath.Join(filepath.Dir(dest), ".soviff-import-"+id)
	f, e := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer root.Remove(tmp)
	_, e = io.Copy(f, r.Body)
	closeErr := f.Close()
	if e != nil {
		return e
	}
	if closeErr != nil {
		return closeErr
	}
	return root.Link(tmp, dest)
}

func watchFolderEvents(ctx context.Context, w model.Workspace, out chan<- model.Event) {
	root := resolveRealPath(w.Path)
	var mu sync.Mutex
	pending := map[string]bool{}
	signal := make(chan struct{}, 1)
	watcher, e := startPlatformWatch([]string{root}, func(paths []string) {
		mu.Lock()
		if len(paths) == 0 {
			pending["."] = true
		}
		for _, p := range paths {
			rel, e := filepath.Rel(root, p)
			if e == nil && filepath.IsLocal(rel) && !shouldIgnoreWorktreePath(filepath.ToSlash(rel)) {
				pending[rel] = true
			}
		}
		send := len(pending) > 0
		mu.Unlock()
		if send {
			select {
			case signal <- struct{}{}:
			default:
			}
		}
	})
	if e != nil {
		return
	}
	defer watcher.Close()
	for {
		select {
		case <-ctx.Done():
			return
		case <-signal:
		}
		timer := time.NewTimer(watchDebounce)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		mu.Lock()
		paths := make([]string, 0, len(pending))
		for p := range pending {
			paths = append(paths, p)
		}
		pending = map[string]bool{}
		mu.Unlock()
		if len(paths) == 0 {
			continue
		}
		data, _ := json.Marshal(map[string]any{"workspaceId": w.ID, "paths": paths})
		select {
		case out <- model.Event{Type: "fs.changed", Data: data, Time: time.Now().UTC()}:
		case <-ctx.Done():
			return
		}
	}
}
