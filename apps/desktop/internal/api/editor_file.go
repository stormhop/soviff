package api

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/unicode"
)

var errEditorConflict = errors.New("File changed on disk")

type editorFile struct {
	ImageType string `json:"imageType,omitempty"`
	Gitlink   bool   `json:"gitlink,omitempty"`
	Content   string `json:"content"`
	Encoding  string `json:"encoding"`
	EOL       string `json:"eol"`
	Mtime     string `json:"mtime"`
	Size      int64  `json:"size"`
	Binary    bool   `json:"binary"`
}

func decodeEditorFile(data []byte) editorFile {
	f := editorFile{Encoding: "utf-8", EOL: "LF", Size: int64(len(data))}
	switch {
	case bytes.HasPrefix(data, []byte{0xff, 0xfe}), bytes.HasPrefix(data, []byte{0xfe, 0xff}):
		order := unicode.BigEndian
		f.Encoding = "utf-16be"
		if data[0] == 0xff {
			order = unicode.LittleEndian
			f.Encoding = "utf-16le"
		}
		codec := unicode.UTF16(order, unicode.ExpectBOM)
		decoded, err := codec.NewDecoder().Bytes(data)
		roundtrip, encodeErr := codec.NewEncoder().Bytes(decoded)
		if err != nil || encodeErr != nil || !bytes.Equal(roundtrip, data) {
			f.Binary = true
		} else {
			f.Content = string(decoded)
		}
	case !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0:
		f.Binary = true
	default:
		if bytes.HasPrefix(data, []byte("\uFEFF")) {
			f.Encoding = "utf-8-bom"
			data = data[3:]
		}
		f.Content = string(data)
	}
	if f.Binary {
		if mime := http.DetectContentType(data); strings.HasPrefix(mime, "image/") {
			f.ImageType = mime
		}
		f.Encoding = "base64"
		f.Content = base64.StdEncoding.EncodeToString(data)
	}
	if strings.Contains(f.Content, "\r\n") {
		f.EOL = "CRLF"
	}
	return f
}
func readEditorFile(root *os.Root, path string) (editorFile, error) {
	var zero editorFile
	if err := sidebarPath(root, path, false); err != nil {
		return zero, err
	}
	info, err := root.Stat(path)
	if err != nil {
		return zero, err
	}
	if !info.Mode().IsRegular() || info.Size() > 64<<20 {
		return zero, errors.New("Expected a regular file up to 64 MiB")
	}
	file, err := root.Open(path)
	if err != nil {
		return zero, err
	}
	defer file.Close()
	info, err = file.Stat()
	if err != nil {
		return zero, err
	}
	data, err := io.ReadAll(io.LimitReader(file, (64<<20)+1))
	if err != nil {
		return zero, err
	}
	after, err := file.Stat()
	if err != nil {
		return zero, err
	}
	if int64(len(data)) != info.Size() || !after.ModTime().Equal(info.ModTime()) {
		return zero, errors.New("File changed during read")
	}
	f := decodeEditorFile(data)
	f.Mtime = strconv.FormatInt(info.ModTime().UnixNano(), 10)
	return f, nil
}
func (a *API) writeEditorFile(root *os.Root, r Request) (editorFile, error) {
	a.editorWrite.Lock()
	defer a.editorWrite.Unlock()
	prev, err := readEditorFile(root, r.Path)
	if err != nil {
		return editorFile{}, err
	}
	if prev.Mtime != r.ExpectedMtime {
		return editorFile{}, errEditorConflict
	}
	if prev.Binary {
		return editorFile{}, errors.New("Cannot edit binary file")
	}
	data := []byte(r.Content)
	switch prev.Encoding {
	case "utf-8-bom":
		data = append([]byte("\uFEFF"), data...)
	case "utf-16be", "utf-16le":
		order := unicode.BigEndian
		if prev.Encoding == "utf-16le" {
			order = unicode.LittleEndian
		}
		data, err = unicode.UTF16(order, unicode.UseBOM).NewEncoder().Bytes(data)
		if err != nil {
			return editorFile{}, err
		}
	}
	if len(data) > 64<<20 {
		return editorFile{}, errors.New("File exceeds 64 MiB")
	}
	tmp := filepath.Join(filepath.Dir(r.Path), ".hunklo-edit-"+rand.Text())
	file, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return editorFile{}, err
	}
	defer root.Remove(tmp)
	if _, err = file.Write(data); err == nil {
		var info os.FileInfo
		info, err = root.Lstat(r.Path)
		if err == nil {
			if !info.Mode().IsRegular() || strconv.FormatInt(info.ModTime().UnixNano(), 10) != prev.Mtime {
				err = errEditorConflict
			} else {
				err = file.Chmod(info.Mode().Perm())
			}
		}
	}
	closeErr := file.Close()
	if err != nil {
		return editorFile{}, err
	}
	if closeErr != nil {
		return editorFile{}, closeErr
	}
	if err = root.Rename(tmp, r.Path); err != nil {
		return editorFile{}, err
	}
	return readEditorFile(root, r.Path)
}
