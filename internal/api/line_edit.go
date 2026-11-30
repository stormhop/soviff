package api

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unicode/utf8"
)

const editFileLimit = 2 * 1024 * 1024
const editTextLimit = 64 * 1024
const editLineLimit = 200

type lineEditPreview struct {
	Start          int    `json:"start"`
	End            int    `json:"end"`
	Text           string `json:"text"`
	FileHash       string `json:"fileHash"`
	ExpectedHead   string `json:"expectedHead"`
	ExpectedIndex  string `json:"expectedIndex"`
	ExpectedBranch string `json:"expectedBranch"`
}

type lineEditResult struct {
	Saved   bool   `json:"saved"`
	Staged  bool   `json:"staged"`
	Message string `json:"message"`
}

type editableRange struct {
	parent *os.Root
	name   string
	info   os.FileInfo
	data   []byte
	first  int
	after  int
	bom    int
	text   string
	digest string
}

func editableComparison(mode string) bool {
	return mode == "" || mode == "working" || mode == "unstaged" || mode == "task"
}

func editableFile(info os.FileInfo) bool {
	return info.Mode().IsRegular() && info.Mode().Perm()&0222 != 0 && info.Size() <= editFileLimit
}

func readEditFile(parent *os.Root, name string) ([]byte, os.FileInfo, error) {
	f, err := parent.OpenFile(name, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, nil, err
	}
	if !editableFile(info) {
		return nil, nil, errors.New("Choose a writable text file up to 2 MB")
	}
	data, err := io.ReadAll(io.LimitReader(f, editFileLimit+1))
	if err != nil {
		return nil, nil, err
	}
	if len(data) > editFileLimit || bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return nil, nil, errors.New("Choose a UTF-8 text file up to 2 MB")
	}
	return data, info, nil
}

func captureRange(req Request) (*editableRange, error) {
	if !editableComparison(req.Mode) || (req.IndexPreview && req.Mode != "unstaged") {
		return nil, errors.New("Choose lines on the working side of the diff")
	}
	if req.Start < 1 || req.End < req.Start || req.End-req.Start >= editLineLimit {
		return nil, errors.New("Select between 1 and 200 lines in one diff hunk")
	}
	if !filepath.IsLocal(req.Path) || filepath.Clean(req.Path) != req.Path {
		return nil, errors.New("Choose a file in this checkout")
	}
	if _, err := agentPath(req.Repo, req.Path); err != nil {
		return nil, errors.New("Choose a regular file inside this checkout")
	}
	var diff Diff
	var err error
	if req.IndexPreview {
		diff, err = IndexPreview(req.Query)
	} else {
		diff, err = ReadDiff(req.Query)
	}
	if err != nil {
		return nil, err
	}
	if !diff.CanEdit || req.Hash == "" || req.Hash != diff.Hash {
		return nil, errors.New("The working diff changed or is read-only. Refresh it before editing")
	}
	selected := make([]string, 0, req.End-req.Start+1)
	for _, line := range diff.Lines {
		if line.Kind == "hunk" && len(selected) > 0 {
			break
		}
		if line.New == req.Start+len(selected) && (line.Kind == "add" || line.Kind == "context") {
			selected = append(selected, strings.TrimSuffix(line.Text, "\r"))
			if len(selected) == cap(selected) {
				break
			}
		}
	}
	if len(selected) != req.End-req.Start+1 {
		return nil, errors.New("Select consecutive working lines from one diff hunk")
	}
	fs, err := os.OpenRoot(req.Repo)
	if err != nil {
		return nil, err
	}
	defer fs.Close()
	parent, err := fs.OpenRoot(filepath.Dir(req.Path))
	if err != nil {
		return nil, err
	}
	e := &editableRange{parent: parent, name: filepath.Base(req.Path)}
	ok := false
	defer func() {
		if !ok {
			parent.Close()
		}
	}()
	e.data, e.info, err = readEditFile(parent, e.name)
	if err != nil {
		return nil, err
	}
	e.digest = fmt.Sprintf("%x:%o", sha256.Sum256(e.data), e.info.Mode().Perm())
	if req.FileHash != "" && e.digest != req.FileHash {
		return nil, errors.New("The file changed on disk. Reload the diff before saving")
	}
	cursor := 0
	for n := 1; n <= req.End; n++ {
		if cursor >= len(e.data) {
			return nil, errors.New("The file no longer matches these diff lines")
		}
		offset := bytes.IndexByte(e.data[cursor:], '\n')
		next := len(e.data)
		if offset >= 0 {
			next = cursor + offset + 1
		}
		if n >= req.Start {
			if n == req.Start {
				e.first = cursor
			}
			content := strings.TrimSuffix(strings.TrimSuffix(string(e.data[cursor:next]), "\n"), "\r")
			if content != selected[n-req.Start] {
				return nil, errors.New("The file no longer matches these diff lines")
			}
		}
		cursor = next
	}
	e.after = cursor
	if e.after-e.first > editTextLimit {
		return nil, errors.New("Select a smaller range of up to 64 KB")
	}
	if e.first == 0 && strings.HasPrefix(selected[0], "\uFEFF") {
		e.bom = len("\uFEFF")
		selected[0] = strings.TrimPrefix(selected[0], "\uFEFF")
	}
	e.text = strings.Join(selected, "\n")
	ok = true
	return e, nil
}

func openLineEdit(req Request, version checkoutVersion) (lineEditPreview, error) {
	e, err := captureRange(req)
	if err != nil {
		return lineEditPreview{}, err
	}
	defer e.parent.Close()
	current, err := readCheckout(req.Repo, true)
	if err != nil {
		return lineEditPreview{}, err
	}
	if current != version {
		return lineEditPreview{}, errors.New("The checkout changed. Refresh the diff before editing")
	}
	return lineEditPreview{req.Start, req.End, e.text, e.digest, version.Head, version.IndexTree, version.Branch}, nil
}

func lineEnding(line []byte) string {
	if bytes.HasSuffix(line, []byte("\r\n")) {
		return "\r\n"
	}
	if bytes.HasSuffix(line, []byte("\n")) {
		return "\n"
	}
	return ""
}

func (e *editableRange) replacement(text string, keepBlank bool) []byte {
	var out bytes.Buffer
	out.Write(e.data[e.first : e.first+e.bom])
	if text == "" && !keepBlank {
		return out.Bytes()
	}
	original := bytes.SplitAfter(e.data[e.first:e.after], []byte("\n"))
	defaultEnding := "\n"
	if i := bytes.IndexByte(e.data[e.first:], '\n'); i > 0 && e.data[e.first+i-1] == '\r' {
		defaultEnding = "\r\n"
	} else if i < 0 && bytes.HasSuffix(e.data[:e.first], []byte("\r\n")) {
		defaultEnding = "\r\n"
	}
	parts := strings.Split(text, "\n")
	for i, s := range parts {
		out.WriteString(s)
		if i == len(parts)-1 {
			out.WriteString(lineEnding(e.data[e.first:e.after]))
		} else if i < len(original) && lineEnding(original[i]) != "" {
			out.WriteString(lineEnding(original[i]))
		} else {
			out.WriteString(defaultEnding)
		}
	}
	return out.Bytes()
}

func (e *editableRange) write(req Request, inserted []byte) error {
	if len(e.data)-(e.after-e.first)+len(inserted) > editFileLimit {
		return errors.New("The edited file would exceed 2 MB")
	}
	name := ".hunklo-edit-" + rand.Text()
	f, err := e.parent.OpenFile(name, os.O_WRONLY|os.O_EXCL|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer e.parent.Remove(name)
	_, err = io.Copy(f, io.MultiReader(bytes.NewReader(e.data[:e.first]), bytes.NewReader(inserted), bytes.NewReader(e.data[e.after:])))
	if err == nil {
		err = f.Chmod(e.info.Mode().Perm())
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	v, err := readCheckout(req.Repo, true)
	if err != nil {
		return err
	}
	if err := verifyGitAction(req.GitAction, v, true); err != nil {
		return err
	}
	data, info, err := readEditFile(e.parent, e.name)
	if err != nil {
		return err
	}
	target, err := os.Lstat(filepath.Join(req.Repo, req.Path))
	if err != nil || !os.SameFile(e.info, info) || !os.SameFile(info, target) || info.Mode() != e.info.Mode() || !bytes.Equal(e.data, data) {
		return errors.New("The file changed on disk. Reload the diff before saving")
	}
	return e.parent.Rename(name, e.name)
}

func saveLineEdit(req Request, version checkoutVersion) (lineEditResult, error) {
	if req.FileHash == "" || req.Replacement == nil {
		return lineEditResult{}, errors.New("Open the line editor before saving")
	}
	text := strings.ReplaceAll(*req.Replacement, "\r\n", "\n")
	if len(text) > editTextLimit || strings.ContainsAny(text, "\x00\r") || !utf8.ValidString(text) {
		return lineEditResult{}, errors.New("Enter UTF-8 text up to 64 KB")
	}
	e, err := captureRange(req)
	if err != nil {
		return lineEditResult{}, err
	}
	defer e.parent.Close()
	part := e.replacement(text, req.KeepBlankLine)
	if !bytes.Equal(part, e.data[e.first:e.after]) {
		if err := e.write(req, part); err != nil {
			return lineEditResult{}, err
		}
	}
	result := lineEditResult{Saved: true, Message: "Saved to working tree"}
	if req.Stage {
		if err := stageEditedLines(req.Repo, req.Path, e.data, req.Start, req.End, part, version); err != nil {
			result.Message = "Saved to working tree. Lines were not staged. " + err.Error()
		} else {
			result.Staged = true
			result.Message = "Saved and staged the selected lines"
		}
	}
	return result, nil
}
