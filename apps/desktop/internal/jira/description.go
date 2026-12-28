package jira

import (
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	ext "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/text"
)

var descriptionParser = goldmark.New(goldmark.WithExtensions(extension.Strikethrough))

func (c Client) PreviewDescription(source string) string {
	if c.AuthType == "server" {
		return c.renderBody(source)
	}
	return parseDescription(descriptionDocument(source, nil))
}

func descriptionDocument(value string, original any) map[string]any {
	source := []byte(strings.ReplaceAll(value, "\r\n", "\n"))
	tree := descriptionParser.Parser().Parse(text.NewReader(source))
	content := descriptionNodes(tree, source, nil)
	existing := map[string][]any{}
	prior, _ := asMap(original)["content"].([]any)
	for _, block := range prior {
		if key := parseDescription(block); key != "" {
			existing[key] = append(existing[key], block)
		}
	}
	for i, block := range content {
		key := parseDescription(block)
		if rows := existing[key]; len(rows) > 0 {
			content[i] = rows[0]
			existing[key] = rows[1:]
		}
	}
	return map[string]any{"type": "doc", "version": 1, "content": content}
}

func descriptionNodes(parent ast.Node, source []byte, marks []any) []any {
	out := []any{}
	addText := func(value string, style []any) {
		if value == "" {
			return
		}
		node := map[string]any{"type": "text", "text": value}
		if len(style) > 0 {
			node["marks"] = style
		}
		out = append(out, node)
	}
	for child := parent.FirstChild(); child != nil; child = child.NextSibling() {
		var block, mark string
		var attrs map[string]any
		switch n := child.(type) {
		case *ast.Text:
			addText(string(n.Segment.Value(source)), marks)
			if n.SoftLineBreak() || n.HardLineBreak() {
				out = append(out, map[string]any{"type": "hardBreak"})
			}
			continue
		case *ast.String:
			addText(string(n.Value), marks)
			continue
		case *ast.CodeSpan:
			addText(string(n.Text(source)), []any{map[string]any{"type": "code"}})
			continue
		case *ast.Emphasis:
			mark = "em"
			if n.Level == 2 {
				mark = "strong"
			}
		case *ext.Strikethrough:
			mark = "strike"
		case *ast.Link:
			mark = "link"
			attrs = map[string]any{"href": string(n.Destination)}
		case *ast.AutoLink:
			addText(string(n.Label(source)), []any{map[string]any{"type": "link", "attrs": map[string]any{"href": string(n.URL(source))}}})
			continue
		case *ast.Image:
			addText("!["+string(n.Text(source))+"]("+string(n.Destination)+")", marks)
			continue
		case *ast.Paragraph, *ast.TextBlock:
			block = "paragraph"
		case *ast.Heading:
			block = "heading"
			attrs = map[string]any{"level": float64(n.Level)}
		case *ast.List:
			block = "bulletList"
			if n.IsOrdered() {
				block = "orderedList"
				attrs = map[string]any{"order": n.Start}
			}
		case *ast.ListItem:
			block = "listItem"
		case *ast.Blockquote:
			block = "blockquote"
		case *ast.ThematicBreak:
			out = append(out, map[string]any{"type": "rule"})
			continue
		case *ast.FencedCodeBlock, *ast.CodeBlock:
			node := map[string]any{"type": "codeBlock", "content": []any{}}
			if value := strings.TrimSuffix(string(child.Lines().Value(source)), "\n"); value != "" {
				node["content"] = []any{map[string]any{"type": "text", "text": value}}
			}
			if fence, ok := child.(*ast.FencedCodeBlock); ok && len(fence.Language(source)) > 0 {
				node["attrs"] = map[string]any{"language": string(fence.Language(source))}
			}
			out = append(out, node)
			continue
		default:
			value := string(n.Text(source))
			if n.Type() == ast.TypeBlock {
				if value != "" {
					out = append(out, map[string]any{"type": "paragraph", "content": []any{map[string]any{"type": "text", "text": value}}})
				}
			} else {
				addText(value, marks)
			}
			continue
		}
		entry := map[string]any{"type": block}
		if attrs != nil {
			entry["attrs"] = attrs
		}
		if mark != "" {
			entry["type"] = mark
			out = append(out, descriptionNodes(child, source, append(marks[:len(marks):len(marks)], entry))...)
		} else {
			entry["content"] = descriptionNodes(child, source, nil)
			out = append(out, entry)
		}
	}
	return out
}
