package api

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/unicode"
)

var errEditorConflict = errors.New("File changed on disk")

type editorFile struct {
	ImageType string `json:"imageType,omitempty"`
	MimeType  string `json:"mimeType,omitempty"`
	Gitlink   bool   `json:"gitlink,omitempty"`
	Content   string `json:"content"`
	Encoding  string `json:"encoding"`
	EOL       string `json:"eol"`
	Mtime     string `json:"mtime"`
	Hash      string `json:"hash,omitempty"`
	Size      int64  `json:"size"`
	Binary    bool   `json:"binary"`
}

func mimeTypeForPath(path string) string {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".png":
		return "image/png"
	case ".apng":
		return "image/apng"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".svg":
		return "image/svg+xml"
	case ".ico":
		return "image/x-icon"
	case ".bmp":
		return "image/bmp"
	case ".avif":
		return "image/avif"
	case ".pdf":
		return "application/pdf"
	case ".mp3":
		return "audio/mpeg"
	case ".wav":
		return "audio/wav"
	case ".m4a":
		return "audio/mp4"
	case ".aac":
		return "audio/aac"
	case ".ogg", ".oga", ".opus":
		return "audio/ogg"
	case ".flac":
		return "audio/flac"
	case ".mp4", ".m4v":
		return "video/mp4"
	case ".mov":
		return "video/quicktime"
	case ".webm":
		return "video/webm"
	default:
		return ""
	}
}

func isMediaMime(mime string) bool {
	return strings.HasPrefix(mime, "audio/") || strings.HasPrefix(mime, "video/")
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
			f.MimeType = mime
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
	if !info.Mode().IsRegular() {
		return zero, errors.New("Expected a regular file")
	}
	extMime := mimeTypeForPath(path)
	if isMediaMime(extMime) || info.Size() > 64<<20 {
		f := editorFile{
			Binary:   true,
			Encoding: "raw",
			EOL:      "LF",
			MimeType: extMime,
			Size:     info.Size(),
			Mtime:    strconv.FormatInt(info.ModTime().UnixNano(), 10),
		}
		if strings.HasPrefix(extMime, "image/") {
			f.ImageType = extMime
		}
		return f, nil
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
	if f.MimeType == "" && extMime != "" {
		f.MimeType = extMime
	}
	if f.ImageType == "" && strings.HasPrefix(extMime, "image/") && extMime != "image/svg+xml" {
		f.ImageType = extMime
	}
	f.Hash = contentHash(data)
	f.Mtime = strconv.FormatInt(info.ModTime().UnixNano(), 10)
	return f, nil
}
func contentHash(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func encodeEditorFile(content, encoding string) ([]byte, error) {
	data := []byte(content)
	switch encoding {
	case "utf-8-bom":
		data = append([]byte("\uFEFF"), data...)
	case "utf-16be", "utf-16le":
		order := unicode.BigEndian
		if encoding == "utf-16le" {
			order = unicode.LittleEndian
		}
		encoded, err := unicode.UTF16(order, unicode.UseBOM).NewEncoder().Bytes(data)
		if err != nil {
			return nil, err
		}
		data = encoded
	}
	if len(data) > 64<<20 {
		return nil, errors.New("File exceeds 64 MiB")
	}
	return data, nil
}

func (a *API) recreateEditorFile(root *os.Root, r Request) (editorFile, error) {
	a.editorWrite.Lock()
	defer a.editorWrite.Unlock()
	data, err := encodeEditorFile(r.Content, r.Encoding)
	if err != nil {
		return editorFile{}, err
	}
	if err = root.MkdirAll(filepath.Dir(r.Path), 0755); err != nil {
		return editorFile{}, err
	}
	if err = sidebarPath(root, r.Path, false); err != nil {
		return editorFile{}, err
	}
	file, err := root.OpenFile(r.Path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if os.IsExist(err) {
		return editorFile{}, errEditorConflict
	}
	if err != nil {
		return editorFile{}, err
	}
	_, err = file.Write(data)
	if err = errors.Join(err, file.Close()); err != nil {
		return editorFile{}, err
	}
	return readEditorFile(root, r.Path)
}

func missingFileCode(err error) error {
	if os.IsNotExist(err) {
		return withErrorCode("file_missing", err)
	}
	return err
}

func (a *API) writeEditorFile(root *os.Root, r Request) (editorFile, error) {
	a.editorWrite.Lock()
	defer a.editorWrite.Unlock()
	prev, err := readEditorFile(root, r.Path)
	if err != nil {
		return editorFile{}, err
	}
	if prev.Mtime != r.ExpectedMtime || r.ExpectedHash != "" && prev.Hash != r.ExpectedHash {
		return editorFile{}, errEditorConflict
	}
	if prev.Binary {
		return editorFile{}, errors.New("Cannot edit binary file")
	}
	data, err := encodeEditorFile(r.Content, prev.Encoding)
	if err != nil {
		return editorFile{}, err
	}
	tmp := filepath.Join(filepath.Dir(r.Path), ".soviff-edit-"+rand.Text())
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
	if info, statErr := root.Lstat(tmp); statErr == nil {
		if next, changed := nextFileVersion(info, prev.Mtime); changed {
			_ = root.Chtimes(tmp, next, next)
		}
	}
	if err = root.Rename(tmp, r.Path); err != nil {
		return editorFile{}, err
	}
	return readEditorFile(root, r.Path)
}

func nextFileVersion(info os.FileInfo, previous string) (time.Time, bool) {
	if strconv.FormatInt(info.ModTime().UnixNano(), 10) != previous {
		return time.Time{}, false
	}
	return info.ModTime().Add(time.Millisecond), true
}

func readEditorFilePath(fullPath string) (editorFile, error) {
	var zero editorFile
	info, err := os.Stat(fullPath)
	if err != nil {
		return zero, err
	}
	if !info.Mode().IsRegular() {
		return zero, errors.New("Expected a regular file")
	}
	extMime := mimeTypeForPath(fullPath)
	if isMediaMime(extMime) || info.Size() > 64<<20 {
		f := editorFile{
			Binary:   true,
			Encoding: "raw",
			EOL:      "LF",
			MimeType: extMime,
			Size:     info.Size(),
			Mtime:    strconv.FormatInt(info.ModTime().UnixNano(), 10),
		}
		if strings.HasPrefix(extMime, "image/") {
			f.ImageType = extMime
		}
		return f, nil
	}
	file, err := os.Open(fullPath)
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
	if f.MimeType == "" && extMime != "" {
		f.MimeType = extMime
	}
	if f.ImageType == "" && strings.HasPrefix(extMime, "image/") && extMime != "image/svg+xml" {
		f.ImageType = extMime
	}
	f.Hash = contentHash(data)
	f.Mtime = strconv.FormatInt(info.ModTime().UnixNano(), 10)
	return f, nil
}

func (a *API) writeEditorFilePath(fullPath string, r Request) (editorFile, error) {
	a.editorWrite.Lock()
	defer a.editorWrite.Unlock()
	resolved, err := filepath.EvalSymlinks(fullPath)
	if err != nil {
		return editorFile{}, err
	}
	prev, err := readEditorFilePath(resolved)
	if err != nil {
		return editorFile{}, err
	}
	if prev.Mtime != r.ExpectedMtime || r.ExpectedHash != "" && prev.Hash != r.ExpectedHash {
		return editorFile{}, errEditorConflict
	}
	if prev.Binary {
		return editorFile{}, errors.New("Cannot edit binary file")
	}
	data, err := encodeEditorFile(r.Content, prev.Encoding)
	if err != nil {
		return editorFile{}, err
	}
	tmp := filepath.Join(filepath.Dir(resolved), ".soviff-edit-"+rand.Text())
	file, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return editorFile{}, err
	}
	defer os.Remove(tmp)
	if _, err = file.Write(data); err == nil {
		var info os.FileInfo
		info, err = os.Lstat(resolved)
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
	if info, statErr := os.Lstat(tmp); statErr == nil {
		if next, changed := nextFileVersion(info, prev.Mtime); changed {
			_ = os.Chtimes(tmp, next, next)
		}
	}
	if err = os.Rename(tmp, resolved); err != nil {
		return editorFile{}, err
	}
	return readEditorFilePath(resolved)
}
