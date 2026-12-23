package api

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type lineRange struct {
	oldStart int
	oldCount int
	newStart int
	newCount int
}

func stageEditedLines(repo, path string, original []byte, start, end int, replacement []byte, expected checkoutVersion) error {
	if validateRepoPath(path) != nil {
		return errors.New("Choose a repository file")
	}
	if !utf8.Valid(original) || !utf8.Valid(replacement) || bytes.ContainsRune(original, 0) || bytes.ContainsRune(replacement, 0) {
		return errors.New("Inline edits support UTF-8 text files")
	}
	sourceLines := splitFileLines(original)
	if start < 1 || end < start || end > len(sourceLines) {
		return errors.New("The selected lines are no longer available. Reload the diff")
	}
	updated := replaceFileLines(sourceLines, start, end, replacement)
	actual, err := readEditedFile(repo, path)
	if err != nil {
		return err
	}
	if !bytes.Equal(actual, updated) {
		return errors.New("The file changed during the edit. Reload the diff and try again")
	}
	if err := rejectCustomFilter(repo, path); err != nil {
		return err
	}
	tx, err := lockReviewedIndex(context.Background(), repo, expected)
	if err != nil {
		return err
	}
	defer tx.close()
	env := tx.env()
	indexContent, indexMode, err := stagedText(repo, path, env, bytes.Contains(original, []byte("\r\n")))
	if err != nil {
		return err
	}
	if len(indexContent) > 4*1024*1024 {
		return errors.New("This file is too large for an inline edit")
	}
	target := replacement
	if indexMode == "" {
		if len(replacement) == 0 {
			return nil
		}
		indexMode, err = worktreeFileMode(repo, path)
		if err != nil {
			return err
		}
	} else {
		if !utf8.Valid(indexContent) || bytes.ContainsRune(indexContent, 0) {
			return errors.New("Inline edits support UTF-8 text files")
		}
		stagedLines := splitFileLines(indexContent)
		first, after, err := mapFileRange(repo, sourceLines, stagedLines, start-1, end)
		if err != nil {
			return err
		}
		part := replacement
		if len(part) > 0 && part[len(part)-1] != '\n' && after < len(stagedLines) && !bytes.Equal(part, []byte("\uFEFF")) {
			ending := lineEnding(stagedLines[after])
			if after > 0 {
				ending = lineEnding(stagedLines[after-1])
			}
			if ending == "" {
				ending = "\n"
			}
			part = append(bytes.Clone(part), ending...)
		}
		target = replaceFileLines(stagedLines, first+1, after, part)
	}
	if indexMode != "100644" && indexMode != "100755" {
		return errors.New("Inline edits support regular text files")
	}
	blob, err := gitCommand(context.Background(), 15*time.Second, repo, bytes.NewReader(target), nil, "hash-object", "-w", "--path="+path, "--stdin")
	if err != nil {
		return err
	}
	_, err = gitCommand(context.Background(), 15*time.Second, repo, nil, env, "update-index", "--add", "--cacheinfo", indexMode, strings.TrimSpace(blob), path)
	if err != nil {
		return err
	}
	actual, err = readEditedFile(repo, path)
	if err != nil {
		return err
	}
	if !bytes.Equal(actual, updated) {
		return errors.New("The file changed during the edit. Reload the diff and try again")
	}
	current, err := readCheckout(repo, false)
	if err != nil {
		return err
	}
	if current.Head != expected.Head || current.Branch != expected.Branch {
		return errors.New("The branch or HEAD changed during the edit. Reload the diff before staging")
	}
	return tx.install()
}

func splitFileLines(content []byte) [][]byte {
	if len(content) == 0 {
		return nil
	}
	lines := bytes.SplitAfter(content, []byte("\n"))
	if len(lines[len(lines)-1]) == 0 {
		lines = lines[:len(lines)-1]
	}
	return lines
}

func replaceFileLines(lines [][]byte, start, end int, replacement []byte) []byte {
	var out bytes.Buffer
	for _, line := range lines[:start-1] {
		out.Write(line)
	}
	out.Write(replacement)
	for _, line := range lines[end:] {
		out.Write(line)
	}
	return out.Bytes()
}

func readEditedFile(repo, path string) ([]byte, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	data, _, err := readEditFile(root, path)
	return data, err
}

func rejectCustomFilter(repo, path string) error {
	output, err := git(repo, "check-attr", "-z", "filter", "--", path)
	if err != nil {
		return err
	}
	parts := strings.Split(output, "\x00")
	if len(parts) < 3 {
		return errors.New("Git returned an invalid file attribute")
	}
	filter := parts[2]
	if filter != "unspecified" && filter != "unset" {
		return errors.New("Inline edits are unavailable for files with a custom Git filter")
	}
	return nil
}

func stagedText(repo, path string, env []string, crlf bool) ([]byte, string, error) {
	output, err := gitCommand(context.Background(), 15*time.Second, repo, nil, env, "ls-files", "--stage", "-z", "--", path)
	if err != nil {
		return nil, "", err
	}
	var mode, blob string
	for _, entry := range strings.Split(output, "\x00") {
		if entry == "" {
			continue
		}
		meta, entryPath, ok := strings.Cut(entry, "\t")
		fields := strings.Fields(meta)
		if !ok || entryPath != path || len(fields) != 3 || fields[2] != "0" || mode != "" {
			return nil, "", errors.New("Resolve the staged file before applying an inline edit")
		}
		mode, blob = fields[0], fields[1]
	}
	if mode == "" {
		return nil, "", nil
	}
	content, err := gitCommand(context.Background(), 15*time.Second, repo, nil, env, "cat-file", "--filters", "--path="+path, blob)
	if err != nil {
		return nil, "", err
	}
	if !crlf && strings.Contains(content, "\r\n") {
		stored, err := gitCommand(context.Background(), 15*time.Second, repo, nil, env, "cat-file", "blob", blob)
		if err != nil {
			return nil, "", err
		}
		if !strings.Contains(stored, "\r\n") {
			content = stored
		}
	}
	roundTrip, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(content), nil, "hash-object", "--path="+path, "--stdin")
	if err != nil {
		return nil, "", err
	}
	if strings.TrimSpace(roundTrip) != blob {
		return nil, "", errors.New("The current Git attributes would also change other staged bytes. Review the file before staging")
	}
	return []byte(content), mode, nil
}

func mapFileRange(repo string, working, indexed [][]byte, first, after int) (int, int, error) {
	if slices.EqualFunc(working, indexed, bytes.Equal) {
		return first, after, nil
	}
	dir, err := os.MkdirTemp("", "soviff-edit-stage-")
	if err != nil {
		return 0, 0, err
	}
	defer os.RemoveAll(dir)
	oldPath := filepath.Join(dir, "index")
	newPath := filepath.Join(dir, "worktree")
	mapSelection := func(reverse bool, from, to int) (int, int, error) {
		if err := writeDiffInput(oldPath, indexed, reverse); err != nil {
			return 0, 0, err
		}
		if err := writeDiffInput(newPath, working, reverse); err != nil {
			return 0, 0, err
		}
		changes, err := diffLineRangesAtPaths(repo, oldPath, newPath)
		if err != nil {
			return 0, 0, err
		}
		if len(changes) == 0 {
			return 0, 0, errors.New("Git could not map this selection to staged lines")
		}
		return indexRange(changes, len(indexed), len(working), from, to)
	}
	left, right, err := mapSelection(false, first, after)
	if err != nil {
		return 0, 0, err
	}
	reversedLeft, reversedRight, err := mapSelection(true, len(working)-after, len(working)-first)
	if err != nil || left != len(indexed)-reversedRight || right != len(indexed)-reversedLeft {
		return 0, 0, errors.New("The selected lines have repeated or shifted text and are ambiguous in the index")
	}
	return left, right, nil
}

func writeDiffInput(path string, lines [][]byte, reverse bool) error {
	var out bytes.Buffer
	for i := range lines {
		pos := i
		if reverse {
			pos = len(lines) - 1 - i
		}
		line := lines[pos]
		out.Write(line)
		if line[len(line)-1] != '\n' {
			out.WriteString("\x00\n")
		}
	}
	return os.WriteFile(path, out.Bytes(), 0600)
}

func diffLineRangesAtPaths(repo, oldPath, newPath string) ([]lineRange, error) {
	args := []string{"--no-pager", "-c", "color.ui=false", "-c", "core.quotepath=false", "-c", "diff.algorithm=myers"}
	args = append(args, "-C", repo, "diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "--unified=0", "--inter-hunk-context=0", "--", oldPath, newPath)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, "git", args...)
	command.Env = append(repositoryEnvironment(), "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0", "LC_ALL=C")
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	err := command.Run()
	if err != nil {
		var exit *exec.ExitError
		if !errors.As(err, &exit) || exit.ExitCode() != 1 {
			if ctx.Err() != nil {
				return nil, errors.New("Comparing the staged file with the edit timed out")
			}
			return nil, fmt.Errorf("Compare the staged file with the edit: %s", strings.TrimSpace(stderr.String()))
		}
	}
	return parseDiffRanges(stdout.String())
}

func indexRange(changes []lineRange, oldCount, newCount, first, after int) (int, int, error) {
	left, right := -1, -1
	oldPos, newPos := 0, 0
	ambiguous := errors.New("The selection is ambiguous in the index. Select the entire replacement or stage the hunk")
	segment := func(oldEnd, newEnd int) error {
		from, to := max(first, newPos), min(after, newEnd)
		if from < to {
			a, b := oldPos, oldEnd
			if oldEnd-oldPos == newEnd-newPos {
				a += from - newPos
				b -= newEnd - to
			} else if oldEnd != oldPos && (from != newPos || to != newEnd) {
				return ambiguous
			}
			if right >= 0 && right != a {
				return ambiguous
			}
			if left < 0 {
				left = a
			}
			right = b
		}
		oldPos, newPos = oldEnd, newEnd
		return nil
	}
	for _, h := range changes {
		old, next := h.oldStart, h.newStart
		if h.oldCount > 0 {
			old--
		}
		if h.newCount > 0 {
			next--
		}
		if old < oldPos || next < newPos || old-oldPos != next-newPos || h.oldCount > oldCount-old || h.newCount > newCount-next {
			return 0, 0, errors.New("Git returned an invalid line mapping")
		}
		if err := segment(old, next); err != nil {
			return 0, 0, err
		}
		if err := segment(old+h.oldCount, next+h.newCount); err != nil {
			return 0, 0, err
		}
	}
	if oldCount-oldPos != newCount-newPos {
		return 0, 0, errors.New("Git returned an incomplete line mapping")
	}
	if err := segment(oldCount, newCount); err != nil {
		return 0, 0, err
	}
	if left < 0 || right < left {
		return 0, 0, ambiguous
	}
	return left, right, nil
}

func parseDiffRanges(patch string) ([]lineRange, error) {
	ranges := []lineRange{}
	for _, line := range strings.Split(patch, "\n") {
		if !strings.HasPrefix(line, "@@ ") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 3 {
			return nil, errors.New("Git returned an invalid diff header")
		}
		oldStart, oldCount, err := parseDiffRange(fields[1])
		if err != nil {
			return nil, err
		}
		newStart, newCount, err := parseDiffRange(fields[2])
		if err != nil {
			return nil, err
		}
		ranges = append(ranges, lineRange{oldStart: oldStart, oldCount: oldCount, newStart: newStart, newCount: newCount})
	}
	return ranges, nil
}

func parseDiffRange(value string) (int, int, error) {
	if len(value) < 2 || value[0] != '-' && value[0] != '+' {
		return 0, 0, errors.New("Git returned an invalid diff range")
	}
	begin, countText, explicit := strings.Cut(value[1:], ",")
	start, err := strconv.Atoi(begin)
	if err != nil {
		return 0, 0, err
	}
	count := 1
	if explicit {
		count, err = strconv.Atoi(countText)
	}
	return start, count, err
}
