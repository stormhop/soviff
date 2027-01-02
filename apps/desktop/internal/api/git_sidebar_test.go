package api

import (
	"context"
	"encoding/json"
	"github.com/stormhop/tovvu/apps/desktop/internal/model"
	"github.com/stormhop/tovvu/apps/desktop/internal/testcli"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestSidebarExplorerIgnoreAndBoundaries(t *testing.T) {
	r := repo(t)
	if err := os.WriteFile(filepath.Join(r, ".gitignore"), []byte("cache\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(r, "cache"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(r)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	rows, err := explorerList(context.Background(), root, "")
	if err != nil {
		t.Fatal(err)
	}
	ignored := false
	for _, row := range rows {
		if row.Path == "cache" {
			ignored = row.Ignored
		}
		if row.Path == ".git" {
			t.Fatal(row)
		}
	}
	if !ignored {
		t.Fatal(rows)
	}
	if err = os.Symlink(t.TempDir(), filepath.Join(r, "link")); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"../other", ".git/config", "link/file"} {
		if sidebarPath(root, p, false) == nil {
			t.Fatal(p)
		}
	}
}

func TestSidebarExplorerFollowsDirectorySymlinks(t *testing.T) {
	r := repo(t)
	target := t.TempDir()
	if err := os.WriteFile(filepath.Join(target, "note.md"), []byte("# Hello\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(target, "nested"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(r, "knowledge")); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(r)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	rows, err := explorerList(context.Background(), root, "")
	if err != nil {
		t.Fatal(err)
	}
	foundDir := false
	for _, row := range rows {
		if row.Path == "knowledge" && row.Directory {
			foundDir = true
		}
	}
	if !foundDir {
		t.Fatalf("expected symlinked directory to be listed as directory: %+v", rows)
	}
	children, err := explorerList(context.Background(), root, "knowledge")
	if err != nil {
		t.Fatal(err)
	}
	if len(children) != 2 || children[0].Path != "knowledge/nested" || !children[0].Directory || children[1].Path != "knowledge/note.md" || children[1].Directory {
		t.Fatalf("unexpected children: %+v", children)
	}
	notePath := filepath.Join(r, "knowledge/note.md")
	doc, err := readEditorFilePath(notePath)
	if err != nil || doc.Content != "# Hello\n" {
		t.Fatalf("unexpected read: %+v err=%v", doc, err)
	}
	a := &API{}
	saved, err := a.writeEditorFilePath(notePath, Request{Query: Query{Path: "knowledge/note.md"}, ExpectedMtime: doc.Mtime, Content: "# Updated\n"})
	if err != nil || saved.Content != "# Updated\n" {
		t.Fatalf("unexpected write: %+v err=%v", saved, err)
	}
	if fi, err := os.Lstat(filepath.Join(r, "knowledge")); err != nil || fi.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("symlink was not preserved: %v %v", fi, err)
	}
}
func TestSidebarOperationAndNumstat(t *testing.T) {
	r := repo(t)
	dir, err := resolveGitDir(r)
	if err != nil {
		t.Fatal(err)
	}
	if e := os.WriteFile(filepath.Join(dir, "MERGE_HEAD"), nil, 0600); e != nil {
		t.Fatal(e)
	}
	op, e := operationName(r)
	if e != nil || op != "merge" {
		t.Fatal(op, e)
	}
	if e = os.Mkdir(filepath.Join(dir, "rebase-merge"), 0700); e != nil {
		t.Fatal(e)
	}
	op, e = operationName(r)
	if e != nil || op != "rebase" {
		t.Fatal(op, e)
	}
}

func TestSidebarForkPointCounts(t *testing.T) {
	r := repo(t)
	run(t, r, "switch", "-c", "feature")
	write(t, r, "hello.go", "package hello\n")
	run(t, r, "commit", "-am", "Shorten source")
	write(t, r, "staged.go", "one\n")
	run(t, r, "add", "staged.go")
	write(t, r, "new_test.go", "one\ntwo")
	write(t, r, "schema.generated.ts", "generated\n")
	write(t, r, "binary", "a\x00b")
	write(t, r, ".git/info/exclude", "ignored\n")
	write(t, r, "ignored", "ignored\n")
	result, err := (&API{}).sidebarGit(context.Background(), r, "git/numstat-breakdown", Request{Query: Query{Base: "main"}})
	if err != nil {
		t.Fatal(err)
	}
	counts := result.(map[string]lineCounts)
	if counts["Source"] != (lineCounts{Added: 1, Deleted: 2}) || counts["Tests"].Added != 2 || counts["Generated"].Added != 1 {
		t.Fatal(counts)
	}
}

func TestSidebarOneShotDefaultAgent(t *testing.T) {
	r := repo(t)
	h := NewHarness(&Store{Dir: t.TempDir()})
	defer h.Close()
	a := &API{Harness: h, Store: h.store}
	req := Request{}
	req.Path = r
	result, e := a.workspaceRoute("project/add", req)
	if e != nil {
		t.Fatal(e)
	}
	ws, e := h.workspaceList(result.(model.Project).ID)
	if e != nil {
		t.Fatal(e)
	}
	bin := filepath.Join(t.TempDir(), "fakeagent.exe")
	if out, e := exec.Command("go", "build", "-o", bin, "../../cmd/fakeagent").CombinedOutput(); e != nil {
		t.Fatal(e, string(out))
	}
	scenario := filepath.Join(t.TempDir(), "steps.jsonl")
	if e = os.WriteFile(scenario, []byte(`{"op":"text_delta","text":"Update notebook"}`), 0600); e != nil {
		t.Fatal(e)
	}
	if e = h.Configure(AgentRequest{Providers: []Provider{{ID: "fake", Name: "Fake", Kind: "fake", Binary: bin, Scenario: scenario}}}); e != nil {
		t.Fatal(e)
	}
	if _, e = a.SetSettings(json.RawMessage(`{"provider":"fake"}`)); e != nil {
		t.Fatal(e)
	}
	for _, action := range []string{"generate", "fix"} {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		text, e := a.gitAgentAction(ctx, r, Request{WorkspaceID: ws[0].ID, Action: action, Prompt: "Fix failed tests"})
		cancel()
		if e != nil || text != "Update notebook" {
			t.Fatal(text, e)
		}
	}
}

func TestSidebarDeleteModifyConflict(t *testing.T) {
	r := repo(t)
	run(t, r, "switch", "-c", "feature")
	run(t, r, "rm", "hello.go")
	run(t, r, "commit", "-m", "Remove source")
	run(t, r, "switch", "main")
	write(t, r, "hello.go", "locally changed\n")
	run(t, r, "commit", "-am", "Edit source")
	if _, err := git(r, "merge", "feature"); err == nil {
		t.Fatal("expected a delete/modify conflict")
	}
	state, err := gitPublishState(r)
	if err != nil || state.ConflictFiles["hello.go"].Kind != "UD" || state.ConflictFiles["hello.go"].Missing {
		t.Fatal(state.ConflictFiles, err)
	}
	action := GitAction{ExpectedBranch: &state.Branch, ExpectedHead: &state.Head, ExpectedIndex: &state.IndexTree}
	request := Request{Query: Query{Path: "hello.go"}, GitAction: action, Action: "preview"}
	hash, err := reviewConflictDeletion(t.Context(), r, request)
	if err != nil || hash == "" {
		t.Fatal(hash, err)
	}
	request.Action, request.Hash = "resolve", hash
	write(t, r, "hello.go", "changed since preview\n")
	if _, err := reviewConflictDeletion(t.Context(), r, request); err == nil {
		t.Fatal("removed a file changed since the preview")
	}
	request.Action = "preview"
	request.Hash, err = reviewConflictDeletion(t.Context(), r, request)
	if err != nil {
		t.Fatal(err)
	}
	request.Action = "resolve"
	if _, err := reviewConflictDeletion(t.Context(), r, request); err != nil {
		t.Fatal(err)
	}
	if run(t, r, "ls-files", "--unmerged") != "" || run(t, r, "diff", "--cached", "--name-status") != "D\thello.go" {
		t.Fatal("expected a staged deletion")
	}
}

func TestSidebarWatchPaths(t *testing.T) {
	r := repo(t)
	w, err := newRepoWatcher(r, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer w.stop()
	initial, e := w.wait(context.Background(), 0)
	if e != nil {
		t.Fatal(e)
	}
	write(t, r, "changed.md", "text")
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	next, e := w.wait(ctx, initial.Version)
	if e != nil || !slices.Contains(next.Paths, "changed.md") {
		t.Fatalf("expected changed.md: %+v %v", next, e)
	}
}

func TestSidebarContentSearchFallback(t *testing.T) {
	r := repo(t)
	write(t, r, "notes.md", "Searchable notes\nother\n")
	write(t, r, "docs/more.txt", "nothing\nSearchable again\n")
	rows, err := grepFiles(context.Background(), r, ".", "Searchable", fileSearchOptions{})
	if err != nil || len(rows) != 2 || rows[0].Path != "docs/more.txt" || rows[0].Line != 2 || rows[1].Path != "notes.md" || rows[1].Text != "Searchable notes" {
		t.Fatalf("%+v %v", rows, err)
	}
	none, err := grepFiles(context.Background(), r, ".", "absent-text", fileSearchOptions{})
	if err != nil || len(none) != 0 {
		t.Fatalf("%+v %v", none, err)
	}
	folder := t.TempDir()
	write(t, folder, "a.txt", "Searchable here\n")
	plain, err := grepFiles(context.Background(), folder, ".", "Searchable", fileSearchOptions{})
	if err != nil || len(plain) != 1 || plain[0].Path != "a.txt" {
		t.Fatalf("%+v %v", plain, err)
	}
}

func TestSidebarSearchOptions(t *testing.T) {
	name := testcli.PortableName("docs/sub/part:1.txt")
	for _, root := range []string{repo(t), t.TempDir()} {
		write(t, root, name, "Token_1 token2\nTOKEN42\ntoken42 suffix\n")
		write(t, root, "docs/skip/part.txt", "token42\n")
		write(t, root, "docs/note.md", "token42\n")
		for _, search := range []func(context.Context, string, string, string, fileSearchOptions) ([]fileMatch, error){grepFiles, searchFiles} {
			opts := fileSearchOptions{Include: "docs/**/*.txt", Exclude: "**/skip/**", Regex: true, WholeWord: true, CaseSensitive: true}
			rows, err := search(t.Context(), root, ".", "token[0-9]{2}", opts)
			if err != nil || len(rows) != 1 || rows[0].Path != name || rows[0].Line != 3 {
				t.Fatalf("case-sensitive search: %+v %v", rows, err)
			}
			opts.CaseSensitive = false
			rows, err = search(t.Context(), root, ".", "token[0-9]{2}", opts)
			if err != nil || len(rows) != 2 || rows[0].Line != 2 {
				t.Fatalf("case-insensitive search: %+v %v", rows, err)
			}
			if _, err := search(t.Context(), root, ".", "[", opts); err == nil {
				t.Fatal("invalid regex succeeded")
			}
		}
	}
}

func TestSidebarContentSearchSubmatchesAndSnippet(t *testing.T) {
	r := repo(t)
	longPrefix := strings.Repeat("а", 40)
	longSuffix := strings.Repeat("б", 100)
	write(t, r, "ru.json", "  \"k\": \"добавьте папку в PATH\"\n"+longPrefix+"ав"+longSuffix+"\n")
	for _, search := range []func(context.Context, string, string, string, fileSearchOptions) ([]fileMatch, error){grepFiles, searchFiles} {
		rows, err := search(t.Context(), r, ".", "в", fileSearchOptions{})
		if err != nil {
			t.Fatalf("search failed: %v", err)
		}
		if len(rows) != 3 {
			t.Fatalf("expected 3 submatches, got %+v", rows)
		}
		if rows[0].Line != 1 || rows[1].Line != 1 || rows[2].Line != 2 {
			t.Fatalf("unexpected lines: %+v", rows)
		}
		for i, row := range rows {
			runes := []rune(row.Text)
			if row.Start < 0 || row.End <= row.Start || row.End > len(runes) {
				t.Fatalf("row %d invalid span [%d:%d] for %q", i, row.Start, row.End, row.Text)
			}
			if got := string(runes[row.Start:row.End]); got != "в" {
				t.Fatalf("row %d highlight = %q, want %q in %q", i, got, "в", row.Text)
			}
		}
		if !strings.HasPrefix(rows[2].Text, "...") || !strings.HasSuffix(rows[2].Text, "...") {
			t.Fatalf("expected windowed ellipsis for long line, got %q", rows[2].Text)
		}
	}
}

func TestSidebarDiscardSelectionValidatesEveryPath(t *testing.T) {
	r := repo(t)
	write(t, r, "hello.go", "staged version\n")
	run(t, r, "add", "hello.go")
	write(t, r, "hello.go", "unstaged version\n")
	write(t, r, "tmp[1].txt", "original\n")
	write(t, r, "tmp1.txt", "retain\n")
	current, err := readCheckout(r, true)
	if err != nil {
		t.Fatal(err)
	}
	req := Request{Paths: []string{"hello.go", "tmp[1].txt"}, Action: "preview", GitAction: GitAction{ExpectedBranch: &current.Branch, ExpectedHead: &current.Head, ExpectedIndex: &current.IndexTree}}
	req.Hash, err = discardSelection(t.Context(), r, req)
	if err != nil {
		t.Fatal(err)
	}
	write(t, r, "tmp[1].txt", "later edit\n")
	req.Action = "discard"
	if _, err := discardSelection(t.Context(), r, req); err == nil {
		t.Fatal("discarded after external edit")
	}
	first, err := os.ReadFile(filepath.Join(r, "hello.go"))
	if err != nil || string(first) != "unstaged version\n" {
		t.Fatal(string(first), err)
	}
	req.Action = "preview"
	req.Hash, err = discardSelection(t.Context(), r, req)
	if err != nil {
		t.Fatal(err)
	}
	req.Action = "discard"
	if _, err := discardSelection(t.Context(), r, req); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(r, "hello.go"))
	if err != nil || string(got) != "staged version\n" {
		t.Fatal(string(got), err)
	}
	if _, err := os.Stat(filepath.Join(r, "tmp[1].txt")); !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(r, "tmp1.txt")); err != nil {
		t.Fatal(err)
	}
}

func TestSidebarIndexSelection(t *testing.T) {
	r := t.TempDir()
	run(t, r, "init", "-b", "main")
	write(t, r, "x[1]", "literal path\n")
	write(t, r, "x1", "other file\n")
	ctx := t.Context()
	update := func(unstage bool, paths ...string) error {
		_, err := updateListedIndexPaths(ctx, r, unstage, paths)
		return err
	}
	if err := update(false, "x[1]"); err != nil || run(t, r, "ls-files") != "x[1]" {
		t.Fatal("expected only the selected literal path", err)
	}
	if err := update(true, "x[1]"); err != nil || run(t, r, "ls-files") != "" {
		t.Fatal("could not unstage a new file from an unborn branch", err)
	}
	if err := update(false); err == nil {
		t.Fatal("empty selection staged files")
	}
	if err := update(false, "x1", "missing"); err == nil || run(t, r, "ls-files") != "" {
		t.Fatal("partial selection staged files", err)
	}
	run(t, r, "add", ".")
	run(t, r, "commit", "-m", "Record files")
	run(t, r, "mv", "x1", "renamed")
	if err := update(true, "renamed"); err != nil || run(t, r, "diff", "--cached", "--name-only") != "" {
		t.Fatal("expected both sides of the rename to be unstaged", err)
	}
}

func TestWorkspaceSummaryCountsDivergenceAndFiles(t *testing.T) {
	t.Parallel()
	r := repo(t)
	run(t, r, "switch", "-c", "topic")
	write(t, r, "feature.txt", "first\n")
	run(t, r, "add", "feature.txt")
	run(t, r, "commit", "-m", "Feature")
	run(t, r, "switch", "main")
	run(t, r, "commit", "--allow-empty", "-m", "Independent commit")
	run(t, r, "switch", "topic")
	write(t, r, "feature.txt", "first\nsecond\n")
	run(t, r, "add", "feature.txt")
	write(t, r, "feature.txt", "first\nsecond\nthird\n")
	write(t, r, "new.txt", "new\n")
	summary := func(base string) workspaceSummary {
		t.Helper()
		result, err := (&API{}).sidebarGit(t.Context(), r, "git/workspace-summary", Request{Query: Query{Base: base}})
		if err != nil {
			t.Fatal(err)
		}
		return result.(workspaceSummary)
	}
	s := summary("")
	if s.Base != "main" || s.Ahead == nil || *s.Ahead != 1 || s.Behind == nil || *s.Behind != 1 || s.Files != 2 || s.Added != 4 || s.Deleted != 0 {
		t.Fatalf("diverged workspace: %+v", s)
	}
	s = summary("topic")
	if s.Ahead == nil || *s.Ahead != 0 || s.Behind == nil || *s.Behind != 0 || s.Files != 2 || s.Added != 3 {
		t.Fatalf("current branch: %+v", s)
	}
	s = summary("missing")
	if s.Ahead != nil || s.Behind != nil || s.Files != 2 {
		t.Fatalf("unavailable comparison: %+v", s)
	}
}

func TestSidebarHistoryScopesToBranch(t *testing.T) {
	t.Parallel()
	r := repo(t)
	result, err := (&API{}).sidebarGit(context.Background(), r, "git/history", Request{Query: Query{Base: "main"}})
	if err != nil {
		t.Fatal(err)
	}
	recent := result.(gitHistory)
	if recent.Branch || len(recent.Items) != 1 || recent.Items[0].Subject != "Initial" || recent.Items[0].Author != "Review Tests" || recent.Items[0].Timestamp == 0 {
		t.Fatal(recent)
	}
	run(t, r, "switch", "-c", "feature")
	write(t, r, "a.go", "a\n")
	run(t, r, "add", "a.go")
	run(t, r, "commit", "-m", "Add a | with\ttab")
	run(t, r, "switch", "main")
	run(t, r, "commit", "--allow-empty", "-m", "Independent work")
	run(t, r, "switch", "feature")
	result, err = (&API{}).sidebarGit(context.Background(), r, "git/history", Request{Query: Query{Base: "main"}})
	if err != nil {
		t.Fatal(err)
	}
	branch := result.(gitHistory)
	if !branch.Branch || branch.Ahead != 1 || branch.Behind != 1 || len(branch.Items) != 1 || branch.Items[0].Subject != "Add a | with\ttab" || len(branch.Items[0].ID) != 40 {
		t.Fatal(branch)
	}
	result, err = (&API{}).sidebarGit(context.Background(), r, "git/history", Request{})
	if err != nil {
		t.Fatal(err)
	}
	if all := result.(gitHistory); all.Branch || len(all.Items) != 2 {
		t.Fatal(all)
	}
	empty := t.TempDir()
	run(t, empty, "init", "-b", "main")
	result, err = (&API{}).sidebarGit(context.Background(), empty, "git/history", Request{})
	if err != nil {
		t.Fatal(err)
	}
	if unborn := result.(gitHistory); len(unborn.Items) != 0 || unborn.Items == nil {
		t.Fatal(unborn)
	}
}

func TestSidebarCompareRemoteAndRebase(t *testing.T) {
	r := repo(t)
	origin := t.TempDir()
	run(t, origin, "init", "--bare", "-b", "trunk")
	run(t, r, "remote", "add", "upstream", origin)
	run(t, r, "push", "upstream", "main:trunk")
	run(t, r, "remote", "set-head", "upstream", "trunk")
	run(t, r, "switch", "-c", "topic")
	write(t, r, "topic.txt", "local\n")
	run(t, r, "add", "topic.txt")
	run(t, r, "commit", "-m", "Local work")
	api := &API{}
	result, err := api.sidebarGit(t.Context(), r, "git/branches", Request{Action: "compare", GitAction: GitAction{Remote: "upstream"}})
	if err != nil {
		t.Fatal(err)
	}
	options := result.(branchChoices)
	if options.Primary != "upstream/trunk" || !slices.Contains(options.Refs, "topic") || slices.Contains(options.Refs, "upstream/HEAD") {
		t.Fatal(options)
	}
	run(t, r, "switch", "main")
	write(t, r, "main.txt", "upstream change\n")
	run(t, r, "add", "main.txt")
	run(t, r, "commit", "-m", "Update trunk")
	run(t, r, "push", "upstream", "main:trunk")
	run(t, r, "switch", "topic")
	current, err := readCheckout(r, true)
	if err != nil {
		t.Fatal(err)
	}
	request := Request{Query: Query{Base: "upstream/trunk"}, GitAction: GitAction{Remote: "upstream", ExpectedBranch: &current.Branch, ExpectedHead: &current.Head, ExpectedIndex: &current.IndexTree}}
	if _, err = api.sidebarGit(t.Context(), r, "git/rebase", request); err != nil {
		t.Fatal(err)
	}
	if run(t, r, "branch", "--show-current") != "topic" || run(t, r, "rev-list", "--count", "upstream/trunk..HEAD") != "1" || run(t, r, "show", "HEAD:main.txt") != "upstream change" {
		t.Fatal("unexpected working branch or fork point")
	}
	if _, err = api.sidebarGit(t.Context(), r, "git/rebase", request); err == nil {
		t.Fatal("accepted a stale checkout")
	}
}

func TestGraphCommitDetails(t *testing.T) {
	repo := t.TempDir()
	run(t, repo, "init", "-b", "main")
	run(t, repo, "commit", "--allow-empty", "-m", "Subject", "-m", "First paragraph.\n\nLast paragraph.")
	hash := run(t, repo, "rev-parse", "HEAD")
	run(t, repo, "remote", "add", "origin", repo)
	api := &API{}
	for _, entry := range []struct{ remote, url string }{
		{repo, ""},
		{"git@github.com:team/demo.git", "https://github.com/team/demo/commit/" + hash},
		{"https://gitlab.com/group/team/demo.git", "https://gitlab.com/group/team/demo/-/commit/" + hash},
		{"git@bitbucket.org:team/demo.git", "https://bitbucket.org/team/demo/commits/" + hash},
	} {
		run(t, repo, "remote", "set-url", "origin", entry.remote)
		got, err := api.sidebarGit(t.Context(), repo, "git/graph", Request{Action: "details", Query: Query{Head: hash}})
		if err != nil {
			t.Fatal(err)
		}
		details := got.(map[string]string)
		if details["message"] != "Subject\n\nFirst paragraph.\n\nLast paragraph." || details["url"] != entry.url {
			t.Fatal(details)
		}
	}
}

func TestStructuredGraphDoesNotFallBackToAllBranches(t *testing.T) {
	repo := t.TempDir()
	run(t, repo, "init", "-b", "main")
	api := &API{}
	request := Request{Action: "structured"}
	got, err := api.sidebarGit(t.Context(), repo, "git/graph", request)
	if err != nil || len(got.(gitGraphPage).Commits) != 0 {
		t.Fatalf("empty repository: %v, %v", got, err)
	}
	run(t, repo, "commit", "--allow-empty", "-m", "First")
	request.Base = "gone"
	if _, err := api.sidebarGit(t.Context(), repo, "git/graph", request); err == nil || err.Error() != "The selected branch is no longer available" {
		t.Fatalf("missing branch: %v", err)
	}
}

func TestStructuredGraphExcludesInternalRefsAndCreatesBranch(t *testing.T) {
	repo := t.TempDir()
	run(t, repo, "init", "-b", "main")
	run(t, repo, "commit", "--allow-empty", "-m", "Root commit")
	rootHash := run(t, repo, "rev-parse", "HEAD")
	run(t, repo, "commit", "--allow-empty", "-m", "Tip commit", "-m", "Body details")
	tipHash := run(t, repo, "rev-parse", "HEAD")
	run(t, repo, "update-ref", "refs/tovvu/checkpoints/test-checkpoint", rootHash)
	run(t, repo, "update-ref", "refs/soviff/checkpoints/test-previous", tipHash)
	tree := run(t, repo, "rev-parse", "HEAD^{tree}")
	internal := run(t, repo, "commit-tree", tree, "-m", "Private checkpoint")
	run(t, repo, "update-ref", "refs/soviff/discard/old", internal)
	run(t, repo, "update-ref", "refs/tovvu/discard/new", internal)
	api := &API{}
	got, err := api.sidebarGit(t.Context(), repo, "git/graph", Request{Action: "structured"})
	if err != nil {
		t.Fatal(err)
	}
	page := got.(gitGraphPage)
	if page.Head != tipHash || page.Branch != "main" || len(page.Commits) != 2 {
		t.Fatal(page)
	}
	for _, c := range page.Commits {
		for _, ref := range c.Refs {
			if strings.Contains(ref.ID, "refs/tovvu/") || strings.Contains(ref.Name, "tovvu/") || strings.Contains(ref.Name, "soviff/") {
				t.Fatalf("internal ref leaked: %+v", ref)
			}
		}
	}
	if _, err = api.sidebarGit(t.Context(), repo, "git/checkout", Request{
		Action:     "create-at",
		BranchName: "from-root",
		Query:      Query{Head: rootHash},
	}); err != nil {
		t.Fatal(err)
	}
	if branch := run(t, repo, "branch", "--show-current"); branch != "from-root" {
		t.Fatalf("expected from-root, got %q", branch)
	}
	if head := run(t, repo, "rev-parse", "HEAD"); head != rootHash {
		t.Fatalf("expected HEAD %s, got %s", rootHash, head)
	}
}

func TestSidebarUnstageAllBeforeFirstCommit(t *testing.T) {
	r := t.TempDir()
	run(t, r, "init", "-b", "main")
	write(t, r, "new.txt", "first\n")
	run(t, r, "add", "new.txt")
	current, err := readCheckout(r, true)
	if err != nil {
		t.Fatal(err)
	}
	api := &API{}
	if _, err = api.sidebarGit(t.Context(), r, "git/unstage-all", Request{GitAction: GitAction{ExpectedBranch: &current.Branch, ExpectedHead: &current.Head, ExpectedIndex: &current.IndexTree}}); err != nil {
		t.Fatal(err)
	}
	if got := run(t, r, "status", "--porcelain"); got != "?? new.txt" {
		t.Fatal(got)
	}
}

func TestSidebarUnstageListedPathsBeforeFirstCommit(t *testing.T) {
	t.Parallel()
	r := t.TempDir()
	run(t, r, "init", "-b", "main")
	write(t, r, "a.txt", "alpha\n")
	write(t, r, "b.txt", "beta\n")
	run(t, r, "add", "a.txt", "b.txt")
	current, err := readCheckout(r, true)
	if err != nil {
		t.Fatal(err)
	}
	api := &API{}
	if _, err = api.sidebarGit(t.Context(), r, "git/unstage-all", Request{
		Paths:     []string{"a.txt"},
		GitAction: GitAction{ExpectedBranch: &current.Branch, ExpectedHead: &current.Head, ExpectedIndex: &current.IndexTree},
	}); err != nil {
		t.Fatal(err)
	}
	got := run(t, r, "status", "--porcelain")
	if !strings.Contains(got, "A  b.txt") || !strings.Contains(got, "?? a.txt") {
		t.Fatalf("unexpected status after partial unborn unstage: %q", got)
	}
}

func TestSidebarPullAndSyncErrors(t *testing.T) {
	t.Parallel()
	bare := t.TempDir()
	run(t, bare, "init", "--bare", "-b", "main")
	cloneA := filepath.Join(t.TempDir(), "a")
	run(t, filepath.Dir(cloneA), "clone", bare, cloneA)
	run(t, cloneA, "config", "user.name", "User A")
	run(t, cloneA, "config", "user.email", "a@example.invalid")
	write(t, cloneA, "hello.go", "base\n")
	run(t, cloneA, "add", "hello.go")
	run(t, cloneA, "commit", "-m", "Base")
	run(t, cloneA, "push", "-u", "origin", "main")

	cloneB := filepath.Join(t.TempDir(), "b")
	run(t, filepath.Dir(cloneB), "clone", bare, cloneB)
	run(t, cloneB, "config", "user.name", "User B")
	run(t, cloneB, "config", "user.email", "b@example.invalid")
	write(t, cloneB, "hello.go", "from B\n")
	run(t, cloneB, "commit", "-am", "Change from B")
	run(t, cloneB, "push")

	write(t, cloneA, "hello.go", "from A\n")
	run(t, cloneA, "commit", "-am", "Change from A")

	api := &API{}
	var s publishState
	if code, msg := publishRequest(t, api, "state", Query{Repo: cloneA}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}
	_, err := api.sidebarGit(t.Context(), cloneA, "git/pull", Request{
		Query:     Query{Repo: cloneA},
		GitAction: guardedAction(s),
	})
	if err == nil || errorCode(err) != "git_conflict" || !strings.Contains(err.Error(), "hello.go") {
		t.Fatalf("expected git_conflict mentioning hello.go, got: %v (code=%q)", err, errorCode(err))
	}
	run(t, cloneA, "merge", "--abort")

	run(t, cloneA, "reset", "--hard", "HEAD^")
	run(t, cloneA, "pull", "--ff-only")
	write(t, cloneB, "remote-only.txt", "r\n")
	run(t, cloneB, "add", "remote-only.txt")
	run(t, cloneB, "commit", "-m", "Remote only")
	run(t, cloneB, "push")

	write(t, cloneA, "local-only.txt", "l\n")
	run(t, cloneA, "add", "local-only.txt")
	run(t, cloneA, "commit", "-m", "Local only")

	hook := filepath.Join(bare, "hooks", "pre-receive")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'Sync push declined by policy' >&2\nexit 1\n"), 0700); err != nil {
		t.Fatal(err)
	}
	if code, msg := publishRequest(t, api, "state", Query{Repo: cloneA}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}
	syncAction := guardedAction(s)
	syncAction.Remote = "origin"
	syncAction.Destination = "main"
	syncAction.ExpectedRemoteURLs = s.RemoteURLs["origin"]
	_, err = api.sidebarGit(t.Context(), cloneA, "git/sync", Request{
		Query:     Query{Repo: cloneA},
		GitAction: syncAction,
	})
	if err == nil || errorCode(err) != "git_push_remote_rejected" || !strings.Contains(err.Error(), "Pulled changes, but push failed:") || !strings.Contains(err.Error(), "Sync push declined by policy") {
		t.Fatalf("expected partial sync error with remote hook text, got: %v (code=%q)", err, errorCode(err))
	}
	if _, err := os.Stat(filepath.Join(cloneA, "remote-only.txt")); err != nil {
		t.Fatalf("expected pull portion of sync to have applied remote-only.txt: %v", err)
	}

	run(t, cloneA, "switch", "--detach", "HEAD")
	if code, msg := publishRequest(t, api, "state", Query{Repo: cloneA}, &s); code != 200 {
		t.Fatalf("state: %d %s", code, msg)
	}
	_, err = api.sidebarGit(t.Context(), cloneA, "git/pull", Request{
		Query:     Query{Repo: cloneA},
		GitAction: guardedAction(s),
	})
	if err == nil || !strings.Contains(err.Error(), "Check out a branch before pulling") {
		t.Fatalf("expected detached pull error, got: %v", err)
	}
}

func TestBranchListsStartWithNewestCommits(t *testing.T) {
	r := repo(t)
	for _, branch := range []struct{ name, date string }{
		{"1.0/release", "2001-01-01T00:00:00Z"},
		{"3.0/release", "2003-01-01T00:00:00Z"},
		{"2.0/release", "2002-01-01T00:00:00Z"},
	} {
		t.Setenv("GIT_COMMITTER_DATE", branch.date)
		run(t, r, "switch", "-c", branch.name)
		run(t, r, "commit", "--allow-empty", "-m", branch.name)
	}
	run(t, r, "branch", "2.0/copy")
	run(t, r, "update-ref", "refs/remotes/origin/3.0/release", "3.0/release")
	run(t, r, "branch", "-D", "main")
	local := []string{"3.0/release", "2.0/copy", "2.0/release", "1.0/release"}
	all := []string{"3.0/release", "origin/3.0/release", "2.0/copy", "2.0/release", "1.0/release"}
	api := &API{}
	result, err := api.sidebarGit(t.Context(), r, "git/branches", Request{})
	if err != nil || !slices.Equal(result.([]string), local) {
		t.Fatal(result, err)
	}
	result, err = api.sidebarGit(t.Context(), r, "git/branches", Request{Action: "compare", GitAction: GitAction{Remote: "origin"}})
	if err != nil || !slices.Equal(result.(branchChoices).Refs, all) {
		t.Fatal(result, err)
	}
}

func TestSidebarPathCommit(t *testing.T) {
	t.Parallel()
	r := t.TempDir()
	run(t, r, "init", "-b", "main")
	run(t, r, "config", "user.name", "Test")
	run(t, r, "config", "user.email", "test@example.invalid")
	commit := func(path, body string) string {
		write(t, r, path, body)
		run(t, r, "add", "--all")
		run(t, r, "commit", "-m", path)
		return strings.TrimSpace(run(t, r, "rev-parse", "HEAD"))
	}
	first := commit("[a].txt", "one\n")
	changed := commit("[a].txt", "two\n")
	last := commit("a.txt", "other\n")
	for _, test := range []struct{ name, base, head, path, want string }{
		{"commit below head", first, last, "[a].txt", changed},
		{"literal path", changed, last, "[a].txt", ""},
		{"first commit", "", first, "[a].txt", first},
		{"moved back", last, first, "[a].txt", ""},
	} {
		got, err := (&API{}).sidebarGit(t.Context(), r, "git/path-commit", Request{Query: Query{Base: test.base, Head: test.head, Path: test.path}})
		if err != nil || got != test.want {
			t.Errorf("%s: got %v, %v; want %q", test.name, got, err, test.want)
		}
	}
	if _, err := (&API{}).sidebarGit(t.Context(), r, "git/path-commit", Request{Query: Query{Head: "--all", Path: "a.txt"}}); err == nil {
		t.Error("accepted an invalid commit")
	}
}
