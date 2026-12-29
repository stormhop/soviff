package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

type patchHunk struct {
	start int
	end   int
}

func IndexPreview(q Query) (Diff, error) {
	diff, _, _, err := indexPreview(q)
	return diff, err
}

func indexPreview(q Query) (Diff, File, string, error) {
	if q.Mode != "staged" && q.Mode != "unstaged" {
		return Diff{}, File{}, "", errors.New("Choose staged or unstaged changes")
	}
	snapshot, err := Status(q)
	if err != nil {
		return Diff{}, File{}, "", err
	}
	q.Repo = snapshot.Repo
	var file *File
	for i := range snapshot.Files {
		if snapshot.Files[i].Path == q.Path {
			file = &snapshot.Files[i]
			break
		}
	}
	if file == nil {
		return Diff{}, File{}, "", errors.New("File is no longer in this comparison. Refresh the review.")
	}
	diff, patch, err := readDiffForFile(q, *file)
	previewLimit := ""
	if err != nil {
		switch {
		case errors.Is(err, errUntrackedTooLarge):
			previewLimit = "Preview exceeds the 2 MB limit"
		case errors.Is(err, errDiffTooLarge):
			previewLimit = "Preview exceeds the 4 MB diff limit"
		default:
			return Diff{}, File{}, "", err
		}
		diff = Diff{Lines: []Line{}, Metadata: []string{previewLimit}}
	}
	if file.Status == "?" {
		var hash, mode string
		binary := diff.Binary
		if previewLimit == "" {
			hash, mode, err = worktreeHashFromContentHash(q.Repo, q.Path, diff.Hash)
		} else {
			hash, mode, binary, err = indexSourceHash(q, *file)
		}
		if err != nil {
			return Diff{}, File{}, "", err
		}
		diff.Hash = hash
		diff.Binary = diff.Binary || binary
		if mode == "" {
			diff.Metadata = []string{"File is deleted"}
		} else if file.Status == "?" && len(diff.Lines) == 0 && !diff.Binary && previewLimit == "" {
			diff.Metadata = []string{"Empty file"}
		}
		return diff, *file, patch, nil
	}
	if diff.Binary || previewLimit != "" || file.Status == "U" && !worktreePathIsDirectory(q.Repo, file.Path) {
		hash, mode, _, err := indexSourceHash(q, *file)
		if err != nil {
			return Diff{}, File{}, "", err
		}
		diff.Hash = hash
		if mode == "" {
			diff.Metadata = []string{"File is deleted"}
		}
		return diff, *file, patch, nil
	}
	if len(diff.Metadata) > 0 {
		return diff, *file, patch, nil
	}
	if len(selectableHunks(patch)) > 0 && normalFileMode(q, *file) {
		diff.CanSelectHunks = true
	}
	return diff, *file, patch, nil
}

func normalFileMode(q Query, file File) bool {
	if file.Status != "M" || file.PreviousPath != "" {
		return false
	}
	if q.Mode == "unstaged" {
		mode, err := worktreeFileMode(q.Repo, q.Path)
		return err == nil && (mode == "100644" || mode == "100755")
	}
	modes, err := stagedFileModes(q.Repo, q.Path)
	if err != nil || len(modes) != 1 {
		return false
	}
	return modes[0] == "100644" || modes[0] == "100755"
}

func selectableHunks(patch string) []patchHunk {
	if patch == "" {
		return nil
	}
	lines := strings.SplitAfter(patch, "\n")
	hunks := []patchHunk{}
	preambleValid := false
	inPreamble := true
	diffHeaders, oldHeaders, newHeaders := 0, 0, 0
	for i, raw := range lines {
		line := strings.TrimSuffix(raw, "\n")
		if !inPreamble {
			if strings.HasPrefix(line, "@@") {
				if hunk.FindStringSubmatch(line) == nil || strings.HasPrefix(line, "@@@") {
					return nil
				}
				hunks = append(hunks, patchHunk{start: i})
			}
			continue
		}
		switch {
		case strings.HasPrefix(line, "diff --git "):
			diffHeaders++
		case strings.HasPrefix(line, "--- "):
			oldHeaders++
		case strings.HasPrefix(line, "+++ "):
			newHeaders++
		case strings.HasPrefix(line, "@@"):
			if hunk.FindStringSubmatch(line) == nil || strings.HasPrefix(line, "@@@") {
				return nil
			}
			preambleValid = diffHeaders == 1 && oldHeaders == 1 && newHeaders == 1
			inPreamble = false
			hunks = append(hunks, patchHunk{start: i})
		case strings.HasPrefix(line, "old mode "), strings.HasPrefix(line, "new mode "),
			strings.HasPrefix(line, "new file mode "), strings.HasPrefix(line, "deleted file mode "),
			strings.HasPrefix(line, "rename from "), strings.HasPrefix(line, "rename to "),
			strings.HasPrefix(line, "copy from "), strings.HasPrefix(line, "copy to "),
			strings.HasPrefix(line, "similarity index "), strings.HasPrefix(line, "dissimilarity index "),
			strings.HasPrefix(line, "Binary files "), line == "GIT binary patch":
			return nil
		}
	}
	if !preambleValid || len(hunks) == 0 || diffHeaders != 1 || oldHeaders != 1 || newHeaders != 1 {
		return nil
	}
	for i := range hunks {
		hunks[i].end = len(lines)
		if i+1 < len(hunks) {
			hunks[i].end = hunks[i+1].start
		}
	}
	return hunks
}

func indexSourceHash(q Query, file File) (string, string, bool, error) {
	if q.Mode == "staged" {
		entries, err := git(q.Repo, "ls-files", "--stage", "-z", "--", q.Path)
		if err != nil {
			return "", "", false, err
		}
		var value strings.Builder
		modes := []string{}
		for _, entry := range strings.Split(entries, "\x00") {
			if entry == "" {
				continue
			}
			meta, path, ok := strings.Cut(entry, "\t")
			if !ok || path != q.Path {
				return "", "", false, errors.New("Git returned an invalid index entry")
			}
			fields := strings.Fields(meta)
			if len(fields) != 3 {
				return "", "", false, errors.New("Git returned an invalid index entry")
			}
			modes = append(modes, fields[0])
			value.WriteString(fields[0])
			value.WriteByte(':')
			value.WriteString(fields[1])
			value.WriteByte(':')
			value.WriteString(fields[2])
			value.WriteByte('\n')
		}
		if len(modes) == 0 {
			value.WriteString("absent")
		}
		sum := sha256.Sum256([]byte("index\x00" + value.String()))
		return hex.EncodeToString(sum[:]), strings.Join(modes, ","), false, nil
	}
	return worktreeSourceHash(q.Repo, q.Path)
}

func stagedFileModes(repo, path string) ([]string, error) {
	output, err := git(repo, "ls-files", "--stage", "-z", "--", path)
	if err != nil {
		return nil, err
	}
	modes := []string{}
	for _, entry := range strings.Split(output, "\x00") {
		if entry == "" {
			continue
		}
		meta, entryPath, ok := strings.Cut(entry, "\t")
		fields := strings.Fields(meta)
		if !ok || entryPath != path || len(fields) != 3 {
			return nil, errors.New("Git returned an invalid index entry")
		}
		modes = append(modes, fields[0])
	}
	return modes, nil
}

func worktreeFileMode(repo, path string) (string, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return "", err
	}
	defer root.Close()
	info, err := root.Lstat(path)
	if err != nil {
		return "", err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return "120000", nil
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("Not a regular file")
	}
	if info.Mode().Perm()&0111 != 0 {
		return "100755", nil
	}
	return "100644", nil
}

func worktreeSourceHash(repo, path string) (string, string, bool, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return "", "", false, err
	}
	defer root.Close()
	info, err := root.Lstat(path)
	if os.IsNotExist(err) {
		sum := sha256.Sum256([]byte("worktree\x00absent"))
		return hex.EncodeToString(sum[:]), "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	mode := "100644"
	var source io.ReadCloser
	if info.Mode()&os.ModeSymlink != 0 {
		mode = "120000"
		target, err := root.Readlink(path)
		if err != nil {
			return "", "", false, err
		}
		source = io.NopCloser(strings.NewReader(target))
	} else {
		if !info.Mode().IsRegular() {
			return "", "", false, errors.New("Not a regular file")
		}
		if info.Mode().Perm()&0111 != 0 {
			mode = "100755"
		}
		file, err := root.OpenFile(path, openReadOnlyNoFollow, 0)
		if err != nil {
			return "", "", false, err
		}
		source = file
	}
	defer source.Close()
	contentHash := sha256.New()
	buffer := make([]byte, 32*1024)
	pending := []byte{}
	binary := false
	for {
		n, readErr := source.Read(buffer)
		if n > 0 {
			chunk := buffer[:n]
			if bytes.IndexByte(chunk, 0) >= 0 {
				binary = true
			}
			if _, err := contentHash.Write(chunk); err != nil {
				return "", "", false, err
			}
			data := append(pending, chunk...)
			pending = pending[:0]
			for len(data) > 0 {
				if !utf8.FullRune(data) {
					pending = append(pending, data...)
					break
				}
				r, size := utf8.DecodeRune(data)
				if r == utf8.RuneError && size == 1 {
					binary = true
				}
				data = data[size:]
			}
		}
		if readErr == io.EOF {
			if len(pending) > 0 {
				binary = true
			}
			break
		}
		if readErr != nil {
			return "", "", false, readErr
		}
	}
	value := sha256.New()
	io.WriteString(value, "worktree\x00"+mode+"\x00")
	value.Write(contentHash.Sum(nil))
	return hex.EncodeToString(value.Sum(nil)), mode, binary, nil
}

func worktreeHashFromContentHash(repo, path, contentHash string) (string, string, error) {
	mode, err := worktreeFileMode(repo, path)
	if err != nil {
		return "", "", err
	}
	contentSum, err := hex.DecodeString(contentHash)
	if err != nil || len(contentSum) != sha256.Size {
		return "", "", errors.New("Git returned an invalid content hash")
	}
	value := sha256.New()
	io.WriteString(value, "worktree\x00"+mode+"\x00")
	value.Write(contentSum)
	return hex.EncodeToString(value.Sum(nil)), mode, nil
}

func ChangeIndex(q Query, expectedHash string, hunkIndex *int) error {
	if q.Mode != "staged" && q.Mode != "unstaged" {
		return errors.New("Choose staged or unstaged changes")
	}
	if q.Path == "" {
		return errors.New("Choose a file")
	}
	preview, file, patch, err := indexPreview(q)
	if err != nil {
		return err
	}
	return updateReviewedIndex(q, expectedHash, hunkIndex, preview, file, patch, "")
}

func updateReviewedIndex(q Query, expectedHash string, hunkIndex *int, preview Diff, file File, patch, expectedMtime string) error {
	if expectedHash == "" || preview.Hash != expectedHash {
		return errors.New("This diff changed. Refresh it before updating the index.")
	}
	if hunkIndex == nil {
		if file.Status == "U" {
			if q.Mode != "unstaged" {
				return errors.New("Resolve conflicts before unstaging this file")
			}
			if err := checkResolution(q.Repo, file.Path, expectedMtime); err != nil {
				return err
			}
		}
		if q.Mode == "unstaged" {
			return stageFile(q.Repo, file)
		}
		return unstageFile(q.Repo, file)
	}
	if !preview.CanSelectHunks {
		return errors.New("Select whole-file staging for this change")
	}
	hunks := selectableHunks(patch)
	if *hunkIndex < 0 || *hunkIndex >= len(hunks) {
		return errors.New("Selected hunk is no longer available")
	}
	selected := selectedHunkPatch(patch, hunks[*hunkIndex])
	if q.Mode == "staged" {
		return applyIndexPatch(q.Repo, selected, true)
	}
	return applyIndexPatch(q.Repo, selected, false)
}

func selectedHunkPatch(patch string, selected patchHunk) string {
	lines := strings.SplitAfter(patch, "\n")
	start := 0
	for i, raw := range lines {
		if strings.HasPrefix(strings.TrimSuffix(raw, "\n"), "@@") {
			start = i
			break
		}
	}
	return strings.Join(lines[:start], "") + strings.Join(lines[selected.start:selected.end], "")
}

var unresolvedMarker = regexp.MustCompile(`(?m)^(?:<{7,}|>{7,}|\|{7,})(?:[ \t]|\r?$)`)

func checkResolution(repo, path, expectedMtime string) error {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return err
	}
	defer root.Close()
	info, err := root.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		if expectedMtime != "" {
			return errEditorConflict
		}
		return nil
	}
	file, err := readEditorFile(root, path)
	if err != nil {
		return err
	}
	if expectedMtime != "" && file.Mtime != expectedMtime {
		return errEditorConflict
	}
	if !file.Binary && unresolvedMarker.MatchString(file.Content) {
		return errors.New("Remove the remaining conflict markers before marking this file as resolved")
	}
	return nil
}

func stageFile(repo string, file File) error {
	paths := []string{file.Path}
	if file.PreviousPath != "" {
		paths = append(paths, file.PreviousPath)
	}
	args := []string{"add"}
	if file.Status == "D" || worktreePathIsDirectory(repo, file.Path) {
		args = append(args, "-u")
	}
	args = append(args, "--")
	args = append(args, paths...)
	_, err := git(repo, args...)
	return err
}

func worktreePathIsDirectory(repo, path string) bool {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return false
	}
	defer root.Close()
	info, err := root.Lstat(path)
	return err == nil && info.IsDir()
}

func unstageFile(repo string, file File) error {
	paths := []string{file.Path}
	if file.PreviousPath != "" {
		paths = append(paths, file.PreviousPath)
	}
	if _, err := git(repo, "rev-parse", "--verify", "HEAD"); err == nil {
		_, err = git(repo, append([]string{"restore", "--staged", "--"}, paths...)...)
		return err
	}
	_, err := git(repo, append([]string{"rm", "--cached", "--ignore-unmatch", "-f", "--"}, paths...)...)
	return err
}

func applyIndexPatch(repo, patch string, reverse bool) error {
	args := []string{"-c", "diff.noprefix=false", "-c", "diff.mnemonicprefix=false", "-c", "color.ui=false", "apply", "--cached", "--recount", "--whitespace=nowarn"}
	if reverse {
		args = append(args, "--reverse")
	}
	args = append(args, "-")
	_, err := gitCommand(context.Background(), 15*time.Second, repo, strings.NewReader(patch), nil, args...)
	return err
}
