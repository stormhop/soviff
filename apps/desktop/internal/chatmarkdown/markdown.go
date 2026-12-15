package chatmarkdown

import (
	"bytes"
	"net/url"
	"path"
	"regexp"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

var markdown = goldmark.New(
	goldmark.WithExtensions(extension.GFM),
	goldmark.WithParserOptions(parser.WithInlineParsers(util.Prioritized(fileCitation{}, 100))),
)

func Parse(source []byte) ast.Node {
	return markdown.Parser().Parse(text.NewReader(source))
}

type fileCitation struct{}

func (fileCitation) Trigger() []byte { return []byte{':'} }

var citation = regexp.MustCompile(`^:{1,2}codex-file-citation\{((?:[ \t]*[\w-]+[ \t]*=[ \t]*"(?:[^"\\\r\n]|\\.)*")+[ \t]*)\}`)
var attribute = regexp.MustCompile(`([\w-]+)[ \t]*=[ \t]*"((?:[^"\\]|\\.)*)"`)
var scheme = regexp.MustCompile(`^[a-zA-Z][\w+.-]*:`)
var unescape = strings.NewReplacer(`\"`, `"`, `\\`, `\`)

func (fileCitation) Parse(parent ast.Node, block text.Reader, pc parser.Context) ast.Node {
	line, _ := block.PeekLine()
	if !bytes.HasPrefix(line, []byte(":codex-file-citation{")) && !bytes.HasPrefix(line, []byte("::codex-file-citation{")) {
		return nil
	}
	match := citation.FindSubmatch(line)
	if match == nil || pc.IsInLinkLabel() || block.PrecendingCharacter() == ':' {
		return nil
	}
	values := map[string]string{}
	for _, attr := range attribute.FindAllSubmatch(match[1], -1) {
		key := string(attr[1])
		if _, exists := values[key]; exists {
			return nil
		}
		values[key] = string(attr[2])
	}
	file := unescape.Replace(values["path"])
	if file == "" || strings.HasPrefix(file, "//") || strings.HasSuffix(file, "/") || strings.ContainsAny(file, "\x00\r\n\t") {
		return nil
	}
	href := (&url.URL{Path: file}).EscapedPath()
	if strings.HasPrefix(strings.ToLower(file), "file:///") {
		href = file
		decoded, err := url.PathUnescape(file)
		if err != nil {
			return nil
		}
		file = decoded
	} else if scheme.MatchString(file) {
		return nil
	}
	link := ast.NewLink()
	link.Destination = []byte(href)
	link.AppendChild(link, ast.NewString([]byte(path.Base(file))))
	block.Advance(len(match[0]))
	return link
}
